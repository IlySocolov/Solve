import sharp from 'sharp';

const reducedWidth = 160;
const rectifiedWidth = 256;
const rectifiedFrames = [
  // The detector padding and the two boundary edges can include parts of the frame around the plate.
  [.025, .94, -.07, 1],
  [0, .91, 0, .95],
  [0, 1, -.05, .95],
  [.03, .97, .04, .96],
  [.016, .985, 0, 1],
];

function interpolate(data, width, height, channels, channel, x, y) {
  const left = Math.min(width - 1, Math.max(0, Math.floor(x)));
  const top = Math.min(height - 1, Math.max(0, Math.floor(y)));
  const right = Math.min(width - 1, left + 1);
  const bottom = Math.min(height - 1, top + 1);
  const fx = Math.min(1, Math.max(0, x - left));
  const fy = Math.min(1, Math.max(0, y - top));
  const upper = data[(top * width + left) * channels + channel] * (1 - fx)
    + data[(top * width + right) * channels + channel] * fx;
  const lower = data[(bottom * width + left) * channels + channel] * (1 - fx)
    + data[(bottom * width + right) * channels + channel] * fx;
  return upper * (1 - fy) + lower * fy;
}

function findEdges(pixels, height, side) {
  const half = height / 2;
  const edges = [];
  for (let slope = -0.5; slope <= 0.501; slope += 0.025) {
    for (let y = side === 1 ? 2 : Math.floor(half); y < (side === 1 ? half : height - 2); y += 1) {
      let strength = 0;
      let supportingColumns = 0;
      for (let x = 20; x <= 140; x += 5) {
        const row = y + slope * (x - reducedWidth / 2);
        if (row < 3 || row > height - 4) continue;
        const above = interpolate(pixels, reducedWidth, height, 1, 0, x, row - 2.5);
        const below = interpolate(pixels, reducedWidth, height, 1, 0, x, row + 2.5);
        const contrast = (below - above) * side;
        if (contrast > 5) supportingColumns += 1;
        strength += Math.min(32, Math.max(-12, contrast));
      }
      if (supportingColumns >= 13) edges.push({ y, slope, strength: strength / 25 });
    }
  }
  return edges.sort((a, b) => b.strength - a.strength).slice(0, 100);
}

async function findOutline(crop, width, height) {
  const reducedHeight = Math.round(reducedWidth * height / width);
  const pixels = await crop.clone().resize(reducedWidth, reducedHeight, { fit: 'fill' }).greyscale().raw().toBuffer();
  const topEdges = findEdges(pixels, reducedHeight, 1);
  const bottomEdges = findEdges(pixels, reducedHeight, -1);
  let best;
  for (const top of topEdges) {
    for (const bottom of bottomEdges) {
      const gap = bottom.y - top.y;
      const difference = Math.abs(bottom.slope - top.slope);
      if (gap < 18 || gap > 41 || difference > .17) continue;
      const centered = Math.abs((top.y + bottom.y) / 2 - reducedHeight / 2);
      if (centered > reducedHeight * .19) continue;
      const strength = top.strength + bottom.strength - centered * .30 - difference * 22;
      if (!best || strength > best.strength) best = { top, bottom, strength };
    }
  }
  return best;
}

function rectify(pixels, width, height, edges, frame) {
  const [x0, x1, y0, y1] = frame;
  const scale = width / reducedWidth;
  const rectifiedHeight = Math.round(rectifiedWidth * (edges.bottom.y - edges.top.y) / reducedWidth * (y1 - y0) / (x1 - x0));
  const rgb = Buffer.alloc(rectifiedWidth * rectifiedHeight * 3);
  for (let y = 0; y < rectifiedHeight; y += 1) {
    const progress = y0 + y * (y1 - y0) / (rectifiedHeight - 1);
    for (let x = 0; x < rectifiedWidth; x += 1) {
      const column = reducedWidth * (x0 + x * (x1 - x0) / (rectifiedWidth - 1));
      const upper = edges.top.y + edges.top.slope * (column - reducedWidth / 2);
      const lower = edges.bottom.y + edges.bottom.slope * (column - reducedWidth / 2);
      const row = upper + (lower - upper) * progress;
      for (let channel = 0; channel < 3; channel += 1) {
        rgb[(y * rectifiedWidth + x) * 3 + channel] = Math.round(
          interpolate(pixels, width, height, 3, channel, column * scale, row * scale),
        );
      }
    }
  }
  const raw = { width: rectifiedWidth, height: rectifiedHeight, channels: 3 };
  return { crop: sharp(rgb, { raw }), ...raw };
}

export async function rectifyWashPlate(crop, pixels, width, height) {
  const ratio = width / height;
  if (width < 100 || ratio < 1.65 || ratio > 7) return [];
  const outline = await findOutline(crop, width, height);
  if (!outline) return [];
  return rectifiedFrames.map(frame => rectify(pixels, width, height, outline, frame));
}
