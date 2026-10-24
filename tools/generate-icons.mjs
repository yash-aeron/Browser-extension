// Generates icons/icon16.png, icon48.png, icon128.png.
// Dev-time only — the extension never runs this.
// A hand-rolled PNG encoder (no dependencies): 8-bit RGBA, filter 0, zlib IDAT.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------- minimal PNG encoder ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: none
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- art: indigo rounded square + white bell ----------
// Coordinates x,y in [-1,1], y pointing down. Supersampled for smooth edges.
function inRoundRect(x, y, hw, hh, r) {
  const dx = Math.max(Math.abs(x) - (hw - r), 0);
  const dy = Math.max(Math.abs(y) - (hh - r), 0);
  return dx * dx + dy * dy <= r * r;
}

function inCircle(x, y, cx, cy, r) {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function inBell(x, y) {
  if (inCircle(x, y, 0, -0.72, 0.11)) return true; // top handle nub
  if (inCircle(x, y, 0, -0.26, 0.4)) return true; // dome
  if (y >= -0.26 && y <= 0.4) { // tapered skirt
    const t = (y + 0.26) / 0.66;
    if (Math.abs(x) <= 0.4 + 0.18 * t) return true;
  }
  if (inCircle(x, y, 0, 0.62, 0.14)) return true; // clapper
  return false;
}

const BG = [0x4f, 0x46, 0xe5]; // indigo
const FG = [0xff, 0xff, 0xff]; // white

function renderIcon(size, ss) {
  const rgba = Buffer.alloc(size * size * 4);
  const step = 2 / size / ss;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let bgCov = 0;
      let fgCov = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = -1 + (px * ss + sx + 0.5) * step;
          const y = -1 + (py * ss + sy + 0.5) * step;
          if (inRoundRect(x, y, 0.96, 0.96, 0.26)) {
            bgCov++;
            if (inBell(x, y)) fgCov++;
          }
        }
      }
      const i = (py * size + px) * 4;
      if (bgCov === 0) {
        rgba[i + 3] = 0;
        continue;
      }
      const f = fgCov / bgCov; // blend bell over background, only inside the square
      rgba[i] = Math.round(BG[0] + (FG[0] - BG[0]) * f);
      rgba[i + 1] = Math.round(BG[1] + (FG[1] - BG[1]) * f);
      rgba[i + 2] = Math.round(BG[2] + (FG[2] - BG[2]) * f);
      rgba[i + 3] = Math.round((255 * bgCov) / (ss * ss));
    }
  }
  return encodePng(size, size, rgba);
}

mkdirSync(join(ROOT, 'icons'), { recursive: true });
for (const s of [16, 48, 128]) {
  writeFileSync(join(ROOT, 'icons', `icon${s}.png`), renderIcon(s, s === 16 ? 12 : 8));
}
console.log('icons written: icons/icon16.png icon48.png icon128.png');
