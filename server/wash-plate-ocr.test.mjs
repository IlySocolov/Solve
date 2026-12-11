import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import sharp from 'sharp';
import { readWashPlateJpeg } from './wash-plate-image.mjs';
import { readInternationalWashPlate } from './wash-plate-latin.mjs';
import { recognizeWashPlate } from './wash-plate-ocr.mjs';

test('wash OCR reads the one-line Belarusian trailer layout', async () => {
  // This fixture is a drawn plate on a plain background.
  const sample = await readFile(new URL('./fixtures/wash-belarus-trailer.jpg', import.meta.url));
  const image = readWashPlateJpeg(sample.toString('base64'));
  const result = await recognizeWashPlate(image);
  assert.equal(result.plate, 'A1234B-7');
  assert.ok(result.confidence >= 0.93);
});

test('wash OCR reads a Belarusian plate with two letters before the serial', async () => {
  const sample = await readFile(new URL('./fixtures/wash-belarus-letter-prefix.jpg', import.meta.url));
  const image = readWashPlateJpeg(sample.toString('base64'));
  const result = await recognizeWashPlate(image);
  assert.equal(result.plate, 'AK 6384-2');
  assert.ok(result.confidence >= 0.93);
});

for (const [fixture, expected] of [
  ['armenia-car', '26 EP 493'],
  ['armenia-company-square', '648 TR 32'],
  ['kyrgyzstan-car', '01 274 NBY'],
  ['kyrgyzstan-unknown-region', ''],
]) {
  test(`wash OCR handles the ${fixture} layout`, async () => {
    const sample = await readFile(new URL(`./fixtures/wash-${fixture}.jpg`, import.meta.url));
    const image = readWashPlateJpeg(sample.toString('base64'));
    const result = await recognizeWashPlate(image);
    assert.equal(result.plate, expected);
    if (expected) assert.ok(result.confidence >= 0.93);
  });
}

test('wash OCR recovers the Kyrgyz region cropped out by the detector', async () => {
  const sample = await readFile(new URL('./fixtures/wash-kyrgyzstan-detector-crop.jpg', import.meta.url));
  const { data, info } = await sharp(sample).raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const lostLeft = 219;
  const rightWidth = width - lostLeft;
  const right = await sharp(data, { raw: { width, height, channels } })
    .extract({ left: lostLeft, top: 0, width: rightWidth, height }).raw().toBuffer();
  const options = { executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1 };
  const rightPanel = sharp(right, { raw: { width: rightWidth, height, channels } });
  assert.equal(await readInternationalWashPlate(rightPanel, rightWidth, height, options), null);
  const result = await readInternationalWashPlate(rightPanel, rightWidth, height, options, async () => ({
    crop: sharp(data, { raw: { width, height, channels } }),
    width,
  }));
  assert.equal(result?.plate, '01 777 AAA');
  assert.ok(result.confidence >= 0.93);
});
