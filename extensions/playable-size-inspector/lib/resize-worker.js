'use strict';

/**
 * Tiến trình con thu nhỏ ảnh (tab Tối ưu → Thu nhỏ ảnh), chạy bằng Editor + ELECTRON_RUN_AS_NODE=1 như
 * estimate-worker.js (sharp là native addon, không nạp được trong process Editor).
 *   job:    { sharpAnchors: string[], images: [{ id, input, output, width, height, webpQuality? }] }
 *   result: { sharpSource, images: { [id]: { width, height, bytes, webpBytes? } | { error } } }
 * Ảnh ghi ra file tạm cạnh output rồi đổi tên, để file đích không bao giờ dở dang.
 */

const fs = require('fs');
const { createRequire } = require('module');

function loadSharp(anchors) {
  const errors = [];
  for (const anchor of anchors || []) {
    try {
      return { sharp: createRequire(anchor)('sharp'), source: anchor };
    } catch (error) {
      errors.push(`${anchor}: ${(error && error.message) || error}`);
    }
  }
  throw new Error(`Không nạp được sharp.\n${errors.join('\n')}`);
}

/**
 * Ước tính chạy 2 lượt (2 tiến trình) vì 2 bản sharp không nạp chung được một process (trùng DLL libvips, bản nạp sau
 * dùng lại thư viện của bản trước):
 *   prepare (sharp của Editor = của Cocos): thu nhỏ + Texture Compress như Cocos, ghi ra image.prepared; preset WebP thì
 *            trả luôn byte (builder không nén lại .webp).
 *   webp    (sharp của playable-ads-builder): nén WebP như builder, giữ file đầu vào nếu WebP không nhỏ hơn.
 */
async function prepareOne(sharp, image) {
  let pipeline = sharp(image.input);
  if (image.width && image.height) pipeline = pipeline.resize(image.width, image.height, { fit: 'fill', kernel: 'lanczos3' });
  const pre = image.pre && image.pre.format;
  let buffer;
  if (pre === 'png') buffer = await pipeline.png({ palette: true, quality: image.pre.quality }).toBuffer();
  else if (pre === 'jpg' || pre === 'jpeg') buffer = await pipeline.jpeg({ quality: image.pre.quality }).toBuffer();
  else if (pre === 'webp') {
    const out = await pipeline.webp({ quality: image.pre.quality }).toBuffer();
    return { final: out.length };
  } else buffer = await pipeline.png().toBuffer();
  fs.writeFileSync(image.prepared, buffer);
  return { prepared: image.prepared, bytes: buffer.length };
}

async function webpOne(sharp, image) {
  const input = fs.readFileSync(image.input);
  const webp = await sharp(input).webp({ quality: image.webpQuality || 80 }).toBuffer();
  return { bytes: Math.min(webp.length, input.length), webpBytes: webp.length, sourceBytes: input.length };
}

async function resizeOne(sharp, image) {
  const pipeline = sharp(image.input).resize(image.width, image.height, { fit: 'fill', kernel: 'lanczos3' });
  const ext = String(image.output).toLowerCase();
  const buffer = ext.endsWith('.jpg') || ext.endsWith('.jpeg')
    ? await pipeline.jpeg({ quality: 92 }).toBuffer()
    : await pipeline.png({ compressionLevel: 9 }).toBuffer();
  const temp = `${image.output}.resize-temp`;
  fs.writeFileSync(temp, buffer);
  fs.renameSync(temp, image.output);
  const out = { width: image.width, height: image.height, bytes: buffer.length };
  if (image.webpQuality) {
    out.webpBytes = (await sharp(buffer).webp({ quality: image.webpQuality }).toBuffer()).length;
  }
  return out;
}

async function main() {
  const [jobFile, resultFile] = process.argv.slice(2);
  const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
  const { sharp, source } = loadSharp(job.sharpAnchors);
  const run = job.mode === 'prepare' ? prepareOne : job.mode === 'webp' ? webpOne : resizeOne;
  const images = {};
  for (const image of job.images || []) {
    try {
      images[image.id] = await run(sharp, image);
    } catch (error) {
      images[image.id] = { error: String((error && error.message) || error) };
    }
  }
  fs.writeFileSync(resultFile, JSON.stringify({ sharpSource: source, images }), 'utf8');
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error((error && error.stack) || error);
    process.exit(1);
  });
