// Rendu sûr des notes de patch (PATCH_NOTES.md à la racine du repo, importé `?raw` par le menu).
// Sous-ensemble Markdown volontairement limité et testé : titres `##`, puces `-`, paragraphes, `code`.
// Tout le texte est échappé : le fichier est édité par des agents, jamais par du HTML injecté.

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/`([^`]+)`/g, '<code>$1</code>');

/** Convertit le sous-ensemble Markdown des notes de patch en HTML (titres, listes à puces, paragraphes). */
export function renderPatchNotes(md: string): string {
  const html: string[] = [];
  let list: string[] = [];
  const flush = (): void => {
    if (list.length > 0) { html.push(`<ul>${list.map((li) => `<li>${esc(li)}</li>`).join('')}</ul>`); list = []; }
  };
  for (const raw of md.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('## ')) { flush(); html.push(`<h3>${esc(line.slice(3))}</h3>`); }
    else if (line.startsWith('# ')) { flush(); html.push(`<h3>${esc(line.slice(2))}</h3>`); }
    else if (line.startsWith('- ')) { list.push(line.slice(2)); }
    else if (line === '') { flush(); }
    else { flush(); html.push(`<p>${esc(line)}</p>`); }
  }
  flush();
  return html.join('\n');
}
