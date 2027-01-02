// Rend les PNG de la PWA depuis client/public/icons/embleme.svg, le seul dessin à retoucher, avec Chrome sans fenêtre.
// Les PNG sont versionnés : à relancer quand le dessin change (CHROME=/chemin/vers/chrome npm run gen:icons).
// Chrome garde l'icône d'une appli installée tant que son URL ne change pas : nouveau dessin, nouveau nom de fichier.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const icon = (end) => fileURLToPath(new URL(`../client/public/icons/embleme${end}`, import.meta.url));
const svg = readFileSync(icon('.svg'), 'utf8');
// Masquable (Android) et écran d'accueil iOS : fond plein bord à bord, dessin dans le disque sûr (80 %).
const full = svg.replace('viewBox="40 40 432 432"', 'viewBox="-44 -44 600 600"')
  .replace('x="40" y="40" width="432" height="432" rx="96"', 'x="-44" y="-44" width="600" height="600"');

for (const [end, size, drawing] of [['-192.png', 192, svg], ['-512.png', 512, svg], ['-maskable-512.png', 512, full]]) {
  execFileSync(process.env.CHROME ?? 'google-chrome', [
    '--headless=new', '--no-sandbox', '--hide-scrollbars', '--default-background-color=00000000',
    `--window-size=${size},${size}`, `--screenshot=${icon(end)}`,
    `data:text/html,${encodeURIComponent(`<style>*{margin:0}svg{display:block}</style>${drawing}`)}`,
  ], { stdio: 'inherit' });
  const png = readFileSync(icon(end));
  if (png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size) throw new Error(`embleme${end} : ${png.readUInt32BE(16)} × ${png.readUInt32BE(20)} au lieu de ${size} px, essayer avec chrome-headless-shell`);
}
