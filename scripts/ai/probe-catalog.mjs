#!/usr/bin/env node
// Contrôle de catalogue de la sonde des modèles (ai-models-probe.yml), sans aucune requête
// à un modèle : un modèle des chaînes qui a quitté le catalogue ou cessé d'être gratuit est
// « mort », et les modèles gratuits capables d'appeler un outil sont proposés à sa place.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * @param {string[]} chain  modèles `fournisseur/id` des chaînes par défaut
 * @param {{ data?: { id: string, isFree?: boolean }[] } | null} kilo  catalogue Kilo (null = illisible : non contrôlé)
 * @param {string[] | null} listed  sortie de `opencode models` (null = illisible : non contrôlé)
 */
export function deadModels(chain, kilo, listed) {
  const kiloFree = kilo && new Set((kilo.data ?? []).filter((m) => m.isFree === true).map((m) => m.id));
  return chain.filter((m) => (
    m.startsWith('kilo-free/') ? kiloFree != null && !kiloFree.has(m.slice('kilo-free/'.length))
      : m.startsWith('opencode/') ? listed != null && !listed.includes(m)
        : false
  ));
}

/** Modèles Kilo gratuits avec appel d'outil, absents des chaînes : candidats de remplacement. */
export function candidates(chain, kilo) {
  return (kilo?.data ?? [])
    .filter((m) => m.isFree === true && (m.supported_parameters ?? []).includes('tools') && !chain.includes(`kilo-free/${m.id}`))
    .map((m) => `kilo-free/${m.id} (contexte ${m.context_length ?? '?'})`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, kiloPath, listedPath, ...chain] = process.argv.slice(2);
  const read = (path, parse) => { try { return parse(readFileSync(path, 'utf8')); } catch { return null; } };
  const kilo = read(kiloPath, JSON.parse);
  if (cmd === 'dead') console.log(deadModels(chain, kilo, read(listedPath, (t) => t.split('\n').map((l) => l.trim()).filter(Boolean))).join('\n'));
  else if (cmd === 'candidates') console.log(candidates(chain, kilo).join('\n'));
  else { console.error('usage : probe-catalog.mjs dead|candidates <kilo.json> <opencode-models.txt> <modèle>...'); process.exit(2); }
}
