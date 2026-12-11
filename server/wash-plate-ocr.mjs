import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import { RequestError } from './orders.mjs';
import { rectifyWashPlate } from './wash-plate-geometry.mjs';
import { readInternationalWashPlate, readRectifiedInternationalWashPlate } from './wash-plate-latin.mjs';

const modelDirectory = new URL('./models/wash-plate/', import.meta.url);
const detectorSize = 512;
const alphabet = '_0123456789ABCEHKMOPTXY';
const cyrillic = { A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х', Y: 'У' };
const plateShape = /^([ABCEHKMOPTXY]\d{3}[ABCEHKMOPTXY]{2})(\d{2,3})$/;
const options = { executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1 };
const strictConfidence = { minimum: .62, average: .86 };
const rectifiedConfidence = { minimum: .48, average: .86 };
let sessions;
let requestsInFlight = 0;

function models() {
  sessions ??= Promise.all(['detector', 'reader'].map(name =>
    InferenceSession.create(fileURLToPath(new URL(name + '.onnx', modelDirectory)), options),
  )).catch(error => {
    sessions = undefined;
    throw error;
  });
  return sessions;
}

async function makeDetectorInput(source, width, height) {
  const scale = detectorSize / Math.max(width, height);
  const resizedWidth = Math.max(1, Math.round(width * scale));
  const resizedHeight = Math.max(1, Math.round(height * scale));
  const left = Math.floor((detectorSize - resizedWidth) / 2);
  const top = Math.floor((detectorSize - resizedHeight) / 2);
  const data = await source.clone()
    .resize(resizedWidth, resizedHeight, { fit: 'fill', kernel: 'linear' })
    .extend({
      left, top, right: detectorSize - resizedWidth - left, bottom: detectorSize - resizedHeight - top,
      background: { r: 114, g: 114, b: 114 },
    })
    .raw().toBuffer();
  const plane = detectorSize * detectorSize;
  const input = new Float32Array(3 * plane);
  for (let index = 0; index < plane; index += 1) {
    input[index] = data[index * 3] / 255;
    input[plane + index] = data[index * 3 + 1] / 255;
    input[plane * 2 + index] = data[index * 3 + 2] / 255;
  }
  return {
    tensor: new Tensor('float32', input, [1, 3, detectorSize, detectorSize]),
    scaleX: resizedWidth / width, scaleY: resizedHeight / height, left, top,
  };
}

function plateBoxes(values, geometry, width, height) {
  const boxes = [];
  for (let offset = 0; offset + 6 < values.length; offset += 7) {
    const score = values[offset + 6];
    if (!(score >= 0.4)) continue;
    const x1 = (values[offset + 1] - geometry.left) / geometry.scaleX;
    const y1 = (values[offset + 2] - geometry.top) / geometry.scaleY;
    const x2 = (values[offset + 3] - geometry.left) / geometry.scaleX;
    const y2 = (values[offset + 4] - geometry.top) / geometry.scaleY;
    const horizontalPadding = (x2 - x1) * 0.04;
    const verticalPadding = (y2 - y1) * 0.12;
    const left = Math.max(0, Math.floor(x1 - horizontalPadding));
    const top = Math.max(0, Math.floor(y1 - verticalPadding));
    const right = Math.min(width, Math.ceil(x2 + horizontalPadding));
    const bottom = Math.min(height, Math.ceil(y2 + verticalPadding));
    if (right - left >= 42 && bottom - top >= 12) {
      boxes.push({ left, top, width: right - left, height: bottom - top, score });
    }
  }
  return boxes.sort((a, b) => b.score - a.score).slice(0, 3);
}

async function detectBoxes(detector, source, width, height) {
  const geometry = await makeDetectorInput(source, width, height);
  const detection = await detector.run({ images: geometry.tensor });
  return plateBoxes(detection.output0.data, geometry, width, height);
}

async function findPlateBoxes(detector, source, width, height) {
  const full = await detectBoxes(detector, source, width, height);
  if (full.length) return full;
  const ratio = width / height;
  if (ratio >= 2.6 && ratio <= 6) return [{ left: 0, top: 0, width, height, score: 0 }];

  // The intake guide centers the plate. Magnify that area once if the full frame has no candidate.
  const left = Math.round(width * 0.08);
  const top = Math.round(height * 0.15);
  const centerWidth = width - 2 * left;
  const centerHeight = height - 2 * top;
  if (centerWidth < 100 || centerHeight < 60) return [];
  const center = source.clone().extract({ left, top, width: centerWidth, height: centerHeight });
  const boxes = await detectBoxes(detector, center, centerWidth, centerHeight);
  return boxes.map(box => ({ ...box, left: box.left + left, top: box.top + top }));
}

function foregroundPlateBoxes(boxes, width, height) {
  if (boxes.length < 2) return boxes;
  const area = ({ width: boxWidth, height: boxHeight }) => boxWidth * boxHeight;
  const [largest, ...others] = boxes.toSorted((a, b) => area(b) - area(a));
  const x = (largest.left + largest.width / 2) / width;
  const y = (largest.top + largest.height / 2) / height;
  const nearCenter = Math.abs(x - .5) <= .34 && Math.abs(y - .5) <= .38;
  const dominates = others.every(box => largest.width >= box.width * 1.5 && area(largest) >= area(box) * 2);
  // Select the foreground before reading so a clear plate behind an unreadable subject is not promoted.
  return nearCenter && dominates ? [largest] : boxes;
}

function decodePlate(probabilities, threshold) {
  let text = '';
  let total = 0;
  let minimum = 1;
  let previous = -1;
  for (let offset = 0; offset < probabilities.length; offset += alphabet.length) {
    let best = 0;
    for (let index = 1; index < alphabet.length; index += 1) {
      if (probabilities[offset + index] > probabilities[offset + best]) best = index;
    }
    const emit = best !== 0 && best !== previous;
    previous = best;
    if (!emit) continue;
    const confidence = probabilities[offset + best];
    text += alphabet[best];
    total += confidence;
    minimum = Math.min(minimum, confidence);
  }
  const match = plateShape.exec(text);
  if (!match || minimum < threshold.minimum || total / text.length < threshold.average) return null;
  const [, serial, region] = match;
  const plate = serial.replace(/[A-Z]/g, letter => cyrillic[letter]) + ' ' + region;
  return { plate, confidence: Math.round(total / text.length * 100) / 100 };
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function tilt(crop, width, height) {
  const reducedWidth = 144;
  const reducedHeight = Math.max(12, Math.round(height / width * reducedWidth));
  const values = await crop.clone().resize(reducedWidth, reducedHeight, { fit: 'fill' }).greyscale().raw().toBuffer();
  const threshold = Math.max(135, median([...values]) + 25);
  const edges = [[[], []], [[], []]];
  function record(group, x, direction) {
    for (let step = 0; step < reducedHeight * 0.41; step += 1) {
      const row = direction === 0 ? step : reducedHeight - 1 - step;
      if (values[row * reducedWidth + x] >= threshold && values[(row + (direction ? -1 : 1)) * reducedWidth + x] >= threshold) {
        edges[group][direction].push(row);
        return;
      }
    }
  }
  for (const [group, start, end] of [[0, 0.20, 0.38], [1, 0.63, 0.81]]) {
    for (let x = Math.round(reducedWidth * start); x < reducedWidth * end; x += 2) {
      record(group, x, 0);
      record(group, x, 1);
    }
  }
  if (edges.flat().some(edge => edge.length < 6)) return 0;
  const differences = [0, 1].map(side => median(edges[1][side]) - median(edges[0][side]));
  if (Math.abs(differences[0] - differences[1]) > 4) return 0;
  const angle = -Math.atan((differences[0] + differences[1]) / (2 * 0.43 * reducedWidth)) * 180 / Math.PI;
  return Math.abs(angle) >= 1.15 && Math.abs(angle) <= 10 ? angle : 0;
}

async function readPlate(reader, crop, angle, threshold = strictConfidence) {
  const pixels = await crop.clone().rotate(angle, { background: { r: 60, g: 60, b: 60 } })
    .resize(320, 48, { fit: 'fill', kernel: 'linear' }).raw().toBuffer();
  const plane = 320 * 48;
  const input = new Float32Array(plane * 3);
  for (let index = 0; index < plane; index += 1) {
    input[index] = pixels[index * 3 + 2] / 127.5 - 1;
    input[plane + index] = pixels[index * 3 + 1] / 127.5 - 1;
    input[plane * 2 + index] = pixels[index * 3] / 127.5 - 1;
  }
  const prediction = await reader.run({ x: new Tensor('float32', input, [1, 3, 48, 320]) });
  return decodePlate(prediction[reader.outputNames[0]].data, threshold);
}

async function readRectifiedPlate(reader, crop, pixels, width, height) {
  const variants = await rectifyWashPlate(crop, pixels, width, height);
  if (!variants.length) return null;
  const russian = [];
  for (const { crop: variant } of variants) {
    const result = await readPlate(reader, variant, 0, rectifiedConfidence);
    if (result) russian.push(result);
  }
  const [first, ...others] = russian;
  if (others.some(result => first.plate !== result.plate)) return null;
  if (others.length) return { plate: first.plate, confidence: Math.min(...russian.map(result => result.confidence)) };
  const international = await readRectifiedInternationalWashPlate(variants, options);
  if (first && international && first.plate !== international.plate) return null;
  return international;
}

export async function recognizeWashPlate(image) {
  if (requestsInFlight >= 2) throw new RequestError(429, 'Распознавание занято. Повторите через несколько секунд.');
  requestsInFlight += 1;
  try {
    let decoded;
    try {
      decoded = await sharp(image, { limitInputPixels: 4_000_000 }).autoOrient()
        .toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
    } catch {
      throw new RequestError(400, 'Не удалось прочитать фото. Сделайте новый снимок или введите госномер.');
    }
    const { width, height, channels } = decoded.info;
    const source = sharp(decoded.data, { raw: { width, height, channels } });
    const [detector, reader] = await models();
    const boxes = foregroundPlateBoxes(await findPlateBoxes(detector, source, width, height), width, height);
    let resultForPhoto = null;
    for (const { left, top, width: cropWidth, height: cropHeight, score } of boxes) {
      const raw = { width: cropWidth, height: cropHeight, channels: 3 };
      const pixels = await source.clone().extract({ left, top, width: cropWidth, height: cropHeight }).raw().toBuffer();
      const crop = sharp(pixels, { raw });
      const angle = await tilt(crop, cropWidth, cropHeight);
      const primary = await readPlate(reader, crop, angle * 0.72);
      const secondary = angle ? await readPlate(reader, crop, angle * (primary ? 0.60 : 1)) : null;
      if (primary && secondary && primary.plate !== secondary.plate) return { plate: '' };
      const russian = primary ?? secondary ?? (angle ? await readPlate(reader, crop, 0) : null);
      const expandedLeft = Math.max(0, left - Math.round(cropWidth * .28));
      const expandedWidth = cropWidth + left - expandedLeft;
      const loadExpandedCrop = expandedLeft < left ? async () => {
        const extended = await source.clone()
          .extract({ left: expandedLeft, top, width: expandedWidth, height: cropHeight }).raw().toBuffer();
        return { width: expandedWidth, crop: sharp(extended, { raw: { ...raw, width: expandedWidth } }) };
      } : undefined;
      const result = russian
        ?? await readInternationalWashPlate(crop, cropWidth, cropHeight, options, loadExpandedCrop)
        // Only relax the reading threshold for a single well-detected foreground plate.
        ?? (boxes.length === 1 && score >= .70 ? await readRectifiedPlate(reader, crop, pixels, cropWidth, cropHeight) : null);
      if (!result || (resultForPhoto && resultForPhoto.plate !== result.plate)) return { plate: '' };
      if (!resultForPhoto || result.confidence > resultForPhoto.confidence) resultForPhoto = result;
    }
    return resultForPhoto ?? { plate: '' };
  } finally {
    requestsInFlight -= 1;
  }
}
 
