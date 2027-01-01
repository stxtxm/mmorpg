/// <reference types="node" />
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'node:child_process';

// Version du build : court SHA + date du commit, injectée dans le bundle et affichée
// dans le menu (onglets Infos et Notes de patch) pour identifier la version en jeu.
// Repli « dev » hors checkout git (éditeur sans .git, archive source).
function buildInfo(): string {
  try {
    const sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const date = execSync('git log -1 --format=%cs', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return `${sha} · ${date}`;
  } catch {
    return 'dev';
  }
}

// PWA "propre" : installable, fullscreen, hors-ligne pour le shell, mises à jour auto.
// NB accessibilité : on ne bloque PAS le zoom utilisateur (pas de maximum-scale/user-scalable=no).
// Le canvas seul a touch-action:none pour éviter le pinch-zoom sur le jeu.
export default defineConfig({
  base: './',
  define: { __BUILD_INFO__: JSON.stringify(buildInfo()) },
  server: { host: true, port: 5173 },
  build: {
    target: 'es2022',
    sourcemap: true,
    cssCodeSplit: true,
    // Chunk principal ≈ 2,2 Mo (0,6 Mo compressé) avec les imports profonds Babylon, le triple avec le barrel :
    // l'avertissement ne revient que si le bundle regrossit nettement.
    chunkSizeWarningLimit: 2400
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      // Pas d'injection auto : on enregistre via virtual:pwa-register dans main.ts
      // pour bénéficier du vrai autoUpdate (reload quand un nouveau SW prend la main).
      injectRegister: null,
      includeAssets: [
        'icons/icon.svg',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable-512.png',
      ],
      manifest: {
        name: 'Clairière-du-Vent',
        short_name: 'Clairière',
        description: 'MMORPG d’heroic-fantasy dans le navigateur : une île, un village et sept zones de chasse. Au clavier ou au doigt.',
        lang: 'fr',
        dir: 'ltr',
        theme_color: '#120c07',
        background_color: '#120c07',
        display: 'fullscreen',
        display_override: ['fullscreen', 'standalone', 'minimal-ui'],
        orientation: 'any',
        start_url: '.',
        scope: '.',
        categories: ['games'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icons/icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,json,woff2}'],
        // Plus gros fichier précaché ≈ 2,2 Mo (chunk principal, imports profonds Babylon). Au-delà de la
        // limite, vite-plugin-pwa fait échouer le build : filet contre un retour du barrel (7,4 Mo).
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
});
