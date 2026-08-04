#!/usr/bin/env node

import process from "node:process";
import { pathToFileURL } from "node:url";
import sharp from "sharp";

const DEFAULT_SUPPORT_RATIO = 0.1;

export function extractPixelGrid({ pixels, width, height }, options = {}) {
  if (!(pixels instanceof Uint8Array) || pixels.length !== width * height) {
    throw new Error("pixels must be an 8-bit grayscale array matching width * height");
  }
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new Error("width and height must be positive integers");
  }

  const threshold = options.threshold ?? otsuThreshold(pixels);
  const foreground = options.foreground ?? detectForegroundPolarity(pixels, width, height, threshold);
  const supportRatio = options.supportRatio ?? DEFAULT_SUPPORT_RATIO;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 255) {
    throw new Error("threshold must be from 0 to 255");
  }
  if (foreground !== "light" && foreground !== "dark") {
    throw new Error('foreground must be "light" or "dark"');
  }
  if (!Number.isFinite(supportRatio) || supportRatio <= 0 || supportRatio > 1) {
    throw new Error("supportRatio must be greater than 0 and at most 1");
  }

  const mask = new Uint8Array(pixels.length);
  for (let index = 0; index < pixels.length; index += 1) {
    mask[index] = foreground === "light"
      ? Number(pixels[index] > threshold)
      : Number(pixels[index] <= threshold);
  }

  const horizontalRuns = foregroundRunHistogram(mask, width, height, "horizontal");
  const verticalRuns = foregroundRunHistogram(mask, width, height, "vertical");
  const horizontalUnit = minimumSupportedRun(horizontalRuns, supportRatio);
  const verticalUnit = minimumSupportedRun(verticalRuns, supportRatio);
  const cellSize = Math.min(horizontalUnit ?? Infinity, verticalUnit ?? Infinity);
  if (!Number.isFinite(cellSize)) {
    throw new Error("could not detect a repeated foreground cell span");
  }

  const columns = Math.ceil(width / cellSize);
  const rows = Math.ceil(height / cellSize);
  const cells = [];
  let foregroundCells = 0;
  for (let row = 0; row < rows; row += 1) {
    const startY = row * cellSize;
    const endY = Math.min(height, startY + cellSize);
    const centerY = Math.floor((startY + endY - 1) / 2);
    let output = "";
    for (let column = 0; column < columns; column += 1) {
      const startX = column * cellSize;
      const endX = Math.min(width, startX + cellSize);
      const centerX = Math.floor((startX + endX - 1) / 2);
      const filled = mask[centerY * width + centerX] === 1;
      output += filled ? "#" : ".";
      if (filled) foregroundCells += 1;
    }
    cells.push(output);
  }

  return {
    source: { width, height },
    threshold,
    foreground,
    cellSize,
    runUnits: { horizontal: horizontalUnit, vertical: verticalUnit },
    columns,
    rows,
    foregroundCells,
    cells,
  };
}

export function otsuThreshold(pixels) {
  const histogram = new Uint32Array(256);
  let totalIntensity = 0;
  for (const value of pixels) {
    histogram[value] += 1;
    totalIntensity += value;
  }

  let backgroundCount = 0;
  let backgroundIntensity = 0;
  let bestVariance = -1;
  let bestThreshold = 0;
  for (let threshold = 0; threshold < 255; threshold += 1) {
    backgroundCount += histogram[threshold];
    backgroundIntensity += threshold * histogram[threshold];
    if (backgroundCount === 0) continue;
    const foregroundCount = pixels.length - backgroundCount;
    if (foregroundCount === 0) break;
    const backgroundMean = backgroundIntensity / backgroundCount;
    const foregroundMean = (totalIntensity - backgroundIntensity) / foregroundCount;
    const variance = backgroundCount * foregroundCount * (backgroundMean - foregroundMean) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      bestThreshold = threshold;
    }
  }
  return bestThreshold;
}

export function foregroundRunHistogram(mask, width, height, axis) {
  const histogram = new Map();
  const lineCount = axis === "horizontal" ? height : width;
  const lineLength = axis === "horizontal" ? width : height;
  for (let line = 0; line < lineCount; line += 1) {
    let runLength = 0;
    for (let offset = 0; offset <= lineLength; offset += 1) {
      const filled = offset < lineLength && (axis === "horizontal"
        ? mask[line * width + offset]
        : mask[offset * width + line]);
      if (filled) {
        runLength += 1;
      } else if (runLength > 0) {
        histogram.set(runLength, (histogram.get(runLength) ?? 0) + 1);
        runLength = 0;
      }
    }
  }
  return histogram;
}

export function minimumSupportedRun(histogram, supportRatio = DEFAULT_SUPPORT_RATIO) {
  if (histogram.size === 0) return undefined;
  const maximumCount = Math.max(...histogram.values());
  const requiredCount = Math.max(3, Math.ceil(maximumCount * supportRatio));
  return [...histogram.entries()]
    .filter(([, count]) => count >= requiredCount)
    .sort(([left], [right]) => left - right)[0]?.[0];
}

function detectForegroundPolarity(pixels, width, height, threshold) {
  let light = 0;
  let dark = 0;
  const sample = (value) => {
    if (value > threshold) light += 1;
    else dark += 1;
  };
  for (let x = 0; x < width; x += 1) {
    sample(pixels[x]);
    if (height > 1) sample(pixels[(height - 1) * width + x]);
  }
  for (let y = 1; y < height - 1; y += 1) {
    sample(pixels[y * width]);
    if (width > 1) sample(pixels[y * width + width - 1]);
  }
  return dark >= light ? "light" : "dark";
}

async function decodeGrayscale(path) {
  const { data, info } = await sharp(path)
    .flatten({ background: "#000000" })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { pixels: new Uint8Array(data), width: info.width, height: info.height };
}

function parseArguments(argv) {
  const options = { format: "json" };
  let imagePath;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith("-") && !imagePath) imagePath = argument;
    else if (argument === "--threshold") options.threshold = Number(argv[++index]);
    else if (argument === "--foreground") options.foreground = argv[++index];
    else if (argument === "--support") options.supportRatio = Number(argv[++index]);
    else if (argument === "--format") options.format = argv[++index];
    else if (argument === "--help" || argument === "-h") options.help = true;
    else throw new Error(`unknown argument: ${argument}`);
  }
  return { imagePath, options };
}

function usage() {
  return `Usage: npm run pixel-grid -- <image> [options]

Options:
  --threshold <0-255>          Override automatic Otsu threshold
  --foreground <light|dark>   Override border-based polarity detection
  --support <0-1>             Minimum run-frequency support (default 0.1)
  --format <json|ascii>        Output format (default json)`;
}

async function main() {
  const { imagePath, options } = parseArguments(process.argv.slice(2));
  if (options.help || !imagePath) {
    console.log(usage());
    process.exitCode = imagePath ? 0 : 1;
    return;
  }
  const result = extractPixelGrid(await decodeGrayscale(imagePath), options);
  if (options.format === "ascii") {
    console.log(result.cells.join("\n"));
    console.error(JSON.stringify({ ...result, cells: undefined }));
  } else if (options.format === "json") {
    console.log(JSON.stringify(result, null, 2));
  } else {
    throw new Error('format must be "json" or "ascii"');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
