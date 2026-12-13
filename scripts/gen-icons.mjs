// Génère les icônes PWA (PNG 192/512 + maskable) sans dépendance externe (zlib natif).
// Style simple : fond sombre + disque accent. Remplaçable plus tard par des assets dessinés.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, '..', 'client', 'public', 'icons');
mkdirSync(OUT, { recursive: true });

const BG = [0x0b, 0x10, 0x20, 0xff];
const FG = [0x4f, 0x8c, 0xff, 0xff];

let crcTable;
function crc32(buf) {
  let c;
  const table = crcTable ?? (crcTable = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })());
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function png(size, { maskable = false } = {}) {
  const w = size, h = size;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  const cx = w / 2, cy = h / 2;
  const r = (maskable ? 0.28 : 0.34) * w; // marge safe pour maskable
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter none
    for (let x = 0; x < w; x++) {
      const dx = x - cx, dy = y - cy;
      const inside = dx * dx + dy * dy <= r * r;
      const [cr, cg, cb, ca] = inside ? FG : BG;
      const o = y * (w * 4 + 1) + 1 + x * 4;
      raw[o] = cr; raw[o + 1] = cg; raw[o + 2] = cb; raw[o + 3] = ca;
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

writeFileSync(join(OUT, 'icon-192.png'), png(192));
writeFileSync(join(OUT, 'icon-512.png'), png(512));
writeFileSync(join(OUT, 'icon-maskable-512.png'), png(512, { maskable: true }));

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="MMORPG">
  <rect width="512" height="512" rx="96" fill="#0b1020"/>
  <circle cx="256" cy="256" r="150" fill="#4f8cff"/>
</svg>`;
writeFileSync(join(OUT, 'icon.svg'), svg);

console.log('[gen-icons] écrit icon-192.png, icon-512.png, icon-maskable-512.png, icon.svg ->', OUT);
