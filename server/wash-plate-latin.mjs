import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { InferenceSession, Tensor } from 'onnxruntime-node';

const lineHeight = 48;
const minTensorWidth = 320;
const maxTensorWidth = 448;
const modelDirectory = new URL('./models/wash-plate/', import.meta.url);
const strictConfidence = { minimum: .80, average: .93 };
const rectifiedConfidence = { minimum: .45, average: .80 };

const belarusCar = {
  pattern: /^(?:BY)?(\d{4})([ABCEHIKMOPTX]{2})([1-9])$/,
  format: ([serial, letters, region]) => serial + ' ' + letters + '-' + region,
};
const belarusTrailer = {
  pattern: /^(?:BY)?([ABCEHIKMOPTX]\d{4}[ABCEHIKMOPTX])([1-9])$/,
  format: ([serial, region]) => serial + '-' + region,
};
const belarusTwoLetterPrefix = {
  pattern: /^(?:BY)?([ABCEHIKMOPTX]{2})(\d{4})([1-9])$/,
  format: ([letters, serial, region]) => letters + ' ' + serial + '-' + region,
};
const kyrgyzCar = {
  // The KG country mark under the region can be read on either side of it.
  pattern: /^(?:(?:KG)?(0[1-9]|1[01])|(0[1-9]|1[01])KG)(\d{3})([A-Z]{3})$/,
  format: ([region, regionBeforeMarker, serial, letters]) => [region ?? regionBeforeMarker, serial, letters].join(' '),
};
const armenianCars = [
  { pattern: /^(?:AM)?(\d{2})([A-Z]{2})(\d{3})$/, format: groups => groups.join(' ') },
  { pattern: /^(?:AM)?(\d{3})([A-Z]{2})(\d{2})$/, format: groups => groups.join(' ') },
];
const formats = [
  belarusCar,
  belarusTrailer,
  belarusTwoLetterPrefix,
  kyrgyzCar,
  { pattern: /^(\d{3})([A-Z]{3})(0[1-9]|1\d|20)$/, format: groups => groups.join(' ') },
  ...armenianCars,
  { pattern: /^([A-Z]{2})(\d{3})([A-Z]{2})$/, format: groups => groups.join('-') },
];

const fullLine = [0, 0, 1, 1];
const singleLineCrops = [[.13, .14, .97, .87], [.04, .13, .99, .89], fullLine];
const rectifiedSingleLineCrops = [
  { rectangle: fullLine },
  { rectangle: singleLineCrops[0] },
  // Keep the text row's full height while excluding the separate left country panel.
  { rectangle: [.16, 0, 1, 1], formats: [belarusCar, belarusTrailer, belarusTwoLetterPrefix, ...armenianCars] },
];
const singleLineConfirmations = [
  { formats: [belarusTrailer], rectangle: [.15, .12, .98, .87] },
  { formats: armenianCars, rectangle: [.13, .12, .99, .91] },
  { formats: [kyrgyzCar], rectangle: [.08, .12, .98, .90] },
];
const armenianLineCrops = [[.14, .16, .99, .93], [.16, .10, .99, .92]];
const twoRowCrops = [
  [[.07, .08, .92, .49], [.23, .49, .93, .91]],
  [[.04, .06, .95, .51], [.22, .50, .96, .93]],
];
const armenianRowPattern = /^(?:\d{2}[A-Z]{2}:\d{3}|\d{3}:[A-Z]{2}\d{2})$/;
const armenianTwoRowConfirmation = [[.34, .08, .92, .49], [.27, .50, .96, .93]];
const kyrgyzBodyPattern = /^\d{3}[A-Z]{3}$/;
const kyrgyzCarCrops = [
  [[.02, .02, .22, .57], [.20, .09, 1, .92]],
  [[.04, .04, .21, .60], [.23, .12, .99, .90]],
  [[.03, .04, .23, .59], [.25, .08, 1, .90]],
  [[.04, .02, .22, .58], [.27, .08, 1, .92]],
];

let model;

function latinModel(sessionOptions) {
  model ??= Promise.all([
    InferenceSession.create(fileURLToPath(new URL('latin-reader.onnx', modelDirectory)), sessionOptions),
    readFile(new URL('latin-characters.txt', modelDirectory), 'utf8'),
  ]).then(([reader, chars]) => ({
    reader,
    alphabet: ['', ...chars.trimEnd().split(/\r?\n/), ' '],
  })).catch(error => {
    model = undefined;
    throw error;
  });
  return model;
}

function readCtc(output, alphabet, threshold) {
  if (output.dims.at(-1) !== alphabet.length) throw new Error('Invalid Latin plate reader alphabet.');
  let text = '';
  let previous = -1;
  let total = 0;
  let count = 0;
  let minimum = 1;
  const { data } = output;
  for (let offset = 0; offset < data.length; offset += alphabet.length) {
    let best = 0;
    for (let index = 1; index < alphabet.length; index += 1) {
      if (data[offset + index] > data[offset + best]) best = index;
    }
    const emit = best !== 0 && best !== previous;
    previous = best;
    if (!emit) continue;

    const char = alphabet[best];
    text += char;
    if (/[\s\p{Pd}]/u.test(char)) continue;
    const confidence = data[offset + best];
    total += confidence;
    count += 1;
    minimum = Math.min(minimum, confidence);
  }
  if (!count || minimum < threshold.minimum || total / count < threshold.average) return null;
  return { text: text.normalize('NFKC').toUpperCase().replace(/[\s\p{Pd}]/gu, ''), confidence: total / count };
}

async function readLine({ reader, alphabet }, crop, width, height, rectangle, threshold = strictConfidence) {
  const [x0, y0, x1, y1] = rectangle;
  const left = Math.round(x0 * width);
  const top = Math.round(y0 * height);
  const lineWidth = Math.round(x1 * width) - left;
  const cropHeight = Math.round(y1 * height) - top;
  if (lineWidth < 20 || cropHeight < 9) return null;

  const resizedWidth = Math.min(maxTensorWidth, Math.ceil(lineHeight * lineWidth / cropHeight));
  const tensorWidth = Math.max(minTensorWidth, resizedWidth);
  const pixels = await crop.clone().extract({ left, top, width: lineWidth, height: cropHeight })
    .resize(resizedWidth, lineHeight, { fit: 'fill', kernel: 'linear' }).raw().toBuffer();
  const plane = tensorWidth * lineHeight;
  const input = new Float32Array(3 * plane);
  for (let y = 0; y < lineHeight; y += 1) {
    for (let x = 0; x < resizedWidth; x += 1) {
      const pixel = (y * resizedWidth + x) * 3;
      const index = y * tensorWidth + x;
      input[index] = pixels[pixel + 2] / 127.5 - 1;
      input[plane + index] = pixels[pixel + 1] / 127.5 - 1;
      input[plane * 2 + index] = pixels[pixel] / 127.5 - 1;
    }
  }
  const prediction = await reader.run({
    [reader.inputNames[0]]: new Tensor('float32', input, [1, 3, lineHeight, tensorWidth]),
  });
  return readCtc(prediction[reader.outputNames[0]], alphabet, threshold);
}

function formatPlate(text, confidence, availableFormats = formats) {
  for (const { pattern, format } of availableFormats) {
    const match = pattern.exec(text);
    if (match) return { plate: format(match.slice(1)), confidence };
  }
  return null;
}

function agreedPlate(readings) {
  const [first, ...rest] = readings.filter(Boolean);
  if (!first || !rest.length || rest.some(result => result.plate !== first.plate)) return null;
  return { plate: first.plate, confidence: Math.round(Math.min(first.confidence, ...rest.map(result => result.confidence)) * 100) / 100 };
}

export async function readRectifiedInternationalWashPlate(variants, sessionOptions) {
  const resources = await latinModel(sessionOptions);
  const readings = [];
  for (const { crop, width, height } of variants) {
    const contrast = crop.clone().linear(1.35, -27);
    let best;
    for (const { rectangle, formats } of rectifiedSingleLineCrops) {
      const result = await readLine(resources, contrast, width, height, rectangle, rectifiedConfidence);
      const candidate = result && formatPlate(result.text, result.confidence, formats);
      if (candidate && best && best.plate !== candidate.plate) return null;
      if (candidate && (!best || candidate.confidence > best.confidence)) best = candidate;
    }
    if (best) readings.push(best);
  }
  return agreedPlate(readings);
}

async function readKyrgyzCar(resources, crop, width, height, knownBody) {
  const ratio = width / height;
  if (ratio < 3.2 || ratio > 6) return null;
  if (knownBody) {
    const country = await readLine(resources, crop, width, height, [.09, .54, .24, .93]);
    if (country?.text !== 'KG') return null;
  }
  const readings = [];
  for (const [regionRectangle, mainRectangle] of kyrgyzCarCrops) {
    const region = await readLine(resources, crop, width, height, regionRectangle);
    const body = await readLine(resources, crop, width, height, mainRectangle);
    if (region && body && /^\d{2}$/.test(region.text) && kyrgyzBodyPattern.test(body.text)) {
      readings.push(formatPlate(region.text + body.text, Math.min(region.confidence, body.confidence), [kyrgyzCar]));
    }
  }
  const result = agreedPlate(readings);
  if (knownBody && result?.plate.slice(3).replace(' ', '') !== knownBody) return null;
  return result;
}

export async function readInternationalWashPlate(crop, width, height, sessionOptions, loadExpandedCrop) {
  const ratio = width / height;
  if (ratio < 1 || ratio > 7 || width < 100 || height < 22) return null;
  const resources = await latinModel(sessionOptions);
  const readings = [];
  if (ratio >= 2.6) {
    const rightParts = [];
    for (const rectangle of singleLineCrops) {
      const result = await readLine(resources, crop, width, height, rectangle);
      readings.push(result && formatPlate(result.text, result.confidence));
      if (result && kyrgyzBodyPattern.test(result.text)) rightParts.push(result.text);
    }
    const confirmed = readings.filter(Boolean);
    let extra;
    if (confirmed.length === 1) {
      const plate = confirmed[0].plate.replace(/[ -]/g, '');
      extra = singleLineConfirmations.find(({ formats }) => formats.some(({ pattern }) => pattern.test(plate)));
      if (extra) {
        const result = await readLine(resources, crop, width, height, extra.rectangle);
        readings.push(result && formatPlate(result.text, result.confidence, extra.formats));
      }
    }
    if ((!confirmed.length || extra?.formats === armenianCars) && readings.filter(Boolean).length < 2 && ratio >= 3.2 && ratio <= 6) {
      const country = await readLine(resources, crop, width, height, [.02, .40, .17, .86]);
      if (country?.text === 'AM') {
        for (const rectangle of armenianLineCrops) {
          const result = await readLine(resources, crop, width, height, rectangle);
          readings.push(result && formatPlate(result.text, result.confidence, armenianCars));
        }
        return agreedPlate(readings);
      }
    }
    if (!confirmed.length) {
      const current = await readKyrgyzCar(resources, crop, width, height);
      if (current) return current;
      const [body, ...otherParts] = rightParts;
      // The detector may isolate the right panel of a long Kyrgyz plate.
      if (loadExpandedCrop && otherParts.length && otherParts.every(part => part === body)) {
        const expanded = await loadExpandedCrop();
        return readKyrgyzCar(resources, expanded.crop, expanded.width, height, body);
      }
    }
  } else {
    let armenianCount = 0;
    for (const [top, bottom] of twoRowCrops) {
      const first = await readLine(resources, crop, width, height, top);
      const second = await readLine(resources, crop, width, height, bottom);
      if (!first || !second) continue;
      const { text: upper } = first;
      const { text: lower } = second;
      const confidence = Math.min(first.confidence, second.confidence);
      if (/^\d{4}:[ABCEHIKMOPTX]{2}[1-9]$/.test(upper + ':' + lower)) {
        readings.push(formatPlate(upper + lower, confidence, [belarusCar]));
      } else if (armenianRowPattern.test(upper + ':' + lower)) {
        readings.push(formatPlate(upper + lower, confidence, armenianCars));
        armenianCount += 1;
      }
    }
    if (armenianCount === 1 && readings.length === 1) {
      const [top, bottom] = armenianTwoRowConfirmation;
      const first = await readLine(resources, crop, width, height, top);
      const second = await readLine(resources, crop, width, height, bottom);
      if (first && second && armenianRowPattern.test(first.text + ':' + second.text)) {
        readings.push(formatPlate(first.text + second.text, Math.min(first.confidence, second.confidence), armenianCars));
      }
    }
  }
  return agreedPlate(readings);
}

