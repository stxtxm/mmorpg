import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// PWA "propre" : installable, fullscreen, hors-ligne pour le shell, mises à jour auto.
// NB accessibilité : on ne bloque PAS le zoom utilisateur (pas de maximum-scale/user-scalable=no).
// Le canvas seul a touch-action:none pour éviter le pinch-zoom sur le jeu.
export default defineConfig({
  base: './',
  server: { host: true, port: 5173 },
  build: {
    target: 'es2022',
    sourcemap: true,
    cssCodeSplit: true,
    // Chunk principal ≈ 1,8 Mo depuis les imports profonds Babylon (7,4 Mo avec le barrel) :
    // l'avertissement ne revient que si le bundle regrossit nettement.
    chunkSizeWarningLimit: 2000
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
        name: 'MMORPG Web — prototype accessible',
        short_name: 'MMORPG',
        description: 'MMORPG navigateur 3D (Babylon.js), style WoW simplifié et accessible. Desktop clavier + mobile tactile.',
        lang: 'fr',
        dir: 'ltr',
        theme_color: '#0b1020',
        background_color: '#0b1020',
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
        // Plus gros fichier précaché ≈ 1,8 Mo (chunk principal, imports profonds Babylon). Au-delà de la
        // limite, vite-plugin-pwa fait échouer le build : filet contre un retour du barrel (7,4 Mo).
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
});
