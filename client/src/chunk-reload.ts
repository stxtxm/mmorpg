// Rechargement après un déploiement. Les shaders Babylon sont chargés à la demande dans des
// chunks qui importent le chunk principal : leur nom change à chaque build, et GitHub Pages
// supprime ceux de la version précédente. Une page ouverte avant un déploiement (ou chargée
// pendant) ne trouve plus ses shaders : la scène reste sans matériaux, sans exception visible.
// Vite signale ce cas par `vite:preloadError` ; recharger récupère la nouvelle version.

const KEY = 'mmorpg-chunk-reload-at';
const MIN_GAP_MS = 60_000;

/** Pas plus d'un rechargement par minute : si le chunk manque vraiment, on ne boucle pas. */
export function shouldReload(lastReloadAt: number, now: number): boolean {
  return now - lastReloadAt >= MIN_GAP_MS;
}

export function installChunkReload(): void {
  window.addEventListener('vite:preloadError', (event) => {
    const now = Date.now();
    try {
      if (!shouldReload(Number(sessionStorage.getItem(KEY)) || 0, now)) return;
      sessionStorage.setItem(KEY, String(now));
    } catch {
      return; // stockage indisponible : sans garde-fou, pas de rechargement (risque de boucle)
    }
    event.preventDefault();
    location.reload();
  });
}
