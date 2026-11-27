/**
 * Минимальный PNG-кодировщик (RGBA, 8 бит) — чтобы смотреть кадры движка
 * глазами прямо из node, без браузера и зависимостей. Только node:zlib.
 */
import { deflateSync } from 'node:zlib';

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed), 0);
  return Buffer.concat([length, typed, crc]);
}

function encodePng(width, height, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // бит на канал
  ihdr[9] = 6; // цвет: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Кадры движка (FrameBuffer: width, height, pixels: Uint32Array) в один PNG
 * рядом, с разделителем. scale — целочисленный апскейл nearest-neighbor.
 * toRgb — функция «нативный пиксель → 0xRRGGBB» (engine.pixelToRgb).
 */
export function framesToPng(frames, toRgb, scale = 1) {
  const gap = 4;
  const totalW = frames.reduce((sum, f) => sum + f.width, 0) + gap * (frames.length - 1);
  const totalH = Math.max(...frames.map((f) => f.height));
  const scaledW = totalW * scale;
  const scaledH = totalH * scale;
  const row = Buffer.alloc(scaledW * 4);
  const raw = Buffer.alloc((scaledW * 4 + 1) * scaledH);
  let out = 0;
  for (let y = 0; y < totalH; y++) {
    row.fill(0);
    let x = 0;
    for (const frame of frames) {
      if (y < frame.height) {
        const base = y * frame.width;
        for (let i = 0; i < frame.width; i++) {
          const rgb = toRgb(frame.pixels[base + i]);
          const at = (x + i) * 4 * scale;
          for (let s = 0; s < scale; s++) {
            const o = at + s * 4;
            row[o] = (rgb >> 16) & 255;
            row[o + 1] = (rgb >> 8) & 255;
            row[o + 2] = rgb & 255;
            row[o + 3] = 255;
          }
        }
      }
      x += frame.width + gap;
    }
    for (let s = 0; s < scale; s++) {
      raw[out++] = 0; // фильтр строки: нет
      row.copy(raw, out);
      out += row.length;
    }
  }
  return encodePng(scaledW, scaledH, raw);
}
