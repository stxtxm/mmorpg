import { describe, it, expect } from 'vitest';
import { renderPatchNotes } from '../client/src/patchnotes';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Rendu sûr des notes de patch : sous-ensemble Markdown limité, texte TOUJOURS échappé
// (PATCH_NOTES.md est édité par des agents ; aucune injection HTML).

describe('notes de patch : rendu sûr', () => {
  it('titres, puces et paragraphes', () => {
    const html = renderPatchNotes('# Notes de patch\n\n## 2026-12-23 · Waypoints (#247)\n- Pastille dorée sur la carte.\n- Cooldown 3 s.\n\nTexte libre.');
    expect(html).toContain('<h3>Notes de patch</h3>');
    expect(html).toContain('<h3>2026-12-23 · Waypoints (#247)</h3>');
    expect(html).toContain('<ul><li>Pastille dorée sur la carte.</li><li>Cooldown 3 s.</li></ul>');
    expect(html).toContain('<p>Texte libre.</p>');
  });

  it('échappe le HTML et les caractères spéciaux', () => {
    const html = renderPatchNotes('## <img src=x onerror=alert(1)>\n- <script>alert(1)</script> & "guillemets"');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;guillemets&quot;');
  });

  it('met le `code` en valeur, sans jamais laisser passer de balise dedans', () => {
    expect(renderPatchNotes('- Le message `use` et `<b>`.')).toBe('<ul><li>Le message <code>use</code> et <code>&lt;b&gt;</code>.</li></ul>');
  });

  it('le PATCH_NOTES.md du repo est rendu sans ligne résiduelle', () => {
    const md = readFileSync(resolve(import.meta.dirname, '..', 'PATCH_NOTES.md'), 'utf8');
    const html = renderPatchNotes(md);
    expect(html).toContain('<h3>Notes de patch</h3>');
    expect(html).toContain('Waypoints');
    expect(html).not.toContain('<ul></ul>');
  });
});
