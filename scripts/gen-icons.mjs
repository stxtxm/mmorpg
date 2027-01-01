// Génère les icônes PWA (PNG 192/512 + maskable) sans dépendance externe (zlib natif).
// Le chêne du portail de Clairière-du-Vent dans un anneau de laiton, aux couleurs de l'interface.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, '..', 'client', 'public', 'icons');
mkdirSync(OUT, { recursive: true });

const BG = '#120c07';
// Du fond vers l'avant, dans un carré de 512 : disques { x, y, r } et rectangles { x, y, w, h }.
const SHAPES = [
  { x: 256, y: 256, r: 204, fill: '#6a4c20' }, { x: 256, y: 256, r: 198, fill: '#e9c87c' }, { x: 256, y: 256, r: 178, fill: '#6a4c20' }, { x: 256, y: 256, r: 172, fill: '#2f4a5e' },
  { x: 236, y: 262, w: 40, h: 126, fill: '#7a4f2e' }, { x: 180, y: 376, w: 152, h: 14, fill: '#e8d6ac' },
  { x: 190, y: 244, r: 62, fill: '#2c6b34' }, { x: 322, y: 244, r: 62, fill: '#2c6b34' }, { x: 256, y: 268, r: 58, fill: '#245a2c' },
  { x: 212, y: 186, r: 60, fill: '#3f8a3c' }, { x: 300, y: 186, r: 60, fill: '#3f8a3c' }, { x: 256, y: 162, r: 56, fill: '#5cab49' }, { x: 230, y: 214, r: 46, fill: '#5cab49' },
];
const FRONT_FIRST = [...SHAPES].reverse();
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const colorAt = (x, y) => rgb((FRONT_FIRST.find((s) => (s.r ? (x - s.x) ** 2 + (y - s.y) ** 2 <= s.r ** 2 : x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h)) ?? { fill: BG }).fill);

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
  const k = (maskable ? 640 : 512) / w; // maskable : dessin réduit, il doit tenir dans le disque sûr (80 %)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter none
    for (let x = 0; x < w; x++) {
      const o = y * (w * 4 + 1) + 1 + x * 4;
      const tints = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([a, b]) => colorAt(256 + (x + a - w / 2) * k, 256 + (y + b - h / 2) * k)); // bords lissés
      for (let i = 0; i < 3; i++) raw[o + i] = tints.reduce((sum, t) => sum + t[i], 0) / 4;
      raw[o + 3] = 255;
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

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Clairière-du-Vent">
  <rect width="512" height="512" rx="96" fill="${BG}"/>
${SHAPES.map((s) => (s.r ? `  <circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="${s.fill}"/>` : `  <rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="${s.fill}"/>`)).join('\n')}
</svg>`;
writeFileSync(join(OUT, 'icon.svg'), svg);

console.log('[gen-icons] écrit icon-192.png, icon-512.png, icon-maskable-512.png, icon.svg ->', OUT);
