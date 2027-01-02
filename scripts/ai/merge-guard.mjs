// Garde-fous d'auto-merge : la review d'un modèle gratuit ne porte pas à elle seule la sécurité
// du merge. `decideMerge` est pure ; ai-review lui donne des faits lus par l'API GitHub (jamais
// la sortie de l'agent) et applique sa décision. Règles numérotées comme dans docs/AI_PIPELINE.md.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cleanText } from './trust.mjs';

export const MAX_LINES = 200; // lignes modifiées hors tests/**, docs/** et *.md (règle 3)
export const MAX_CONTENT_LINES = 1500; // même compte, pour une PR faite seulement de modules de contenu et simulée
export const MAX_UNTESTED_LINES = 10; // lignes de code acceptées sans aucun test (règle 5)
export const SMOKE_CHECK = 'smoke navigateur (non bloquant)';

const PROTECTED = [
  // Ce qui fait tourner, configure, déploie ou surveille le pipeline : un agent ne modifie pas seul ce qui le garde.
  /^\.github\//, /^scripts\/ai\//, /^\.opencode\//, /^opencode\.json$/, /^AGENTS\.md$/, /^CLAUDE\.md$/,
  /(^|\/)package(-lock)?\.json$/, /(^|\/)tsconfig[^/]*\.json$/, /(^|\/)vitest\.config\.\w+$/,
  /^server\/cloudflare\/wrangler\.toml$/, /^server\/Dockerfile/, /^deploy\//,
  /^tests\/pipeline/, /^scripts\/test-server-ci\.mjs$/, /^scripts\/bots\/(triage-helper\.mjs|balance-targets\.json)$/,
  // Les juges : ce qui teste ou mesure une PR ne peut pas être modifié par elle (smoke : règle 6 ; simulation : règle 7).
  /^scripts\/(smoke-browser|bots\/walk)\.mjs$/, /^tests\/(server-ws\.mjs|(parity|balance|solids)\.test\.ts|bake-solids\.ts)$/, /^server\/src\/sim\.ts$/,
  // Les hôtes : aucune règle de jeu n'y a sa place, et une erreur y coupe la production ou fait sauter le quota gratuit.
  /^server\/src\/(server|index)\.ts$/, /^server\/cloudflare\/src\/(index|lifecycle)\.ts$/,
  // Ce qui part dans le navigateur de chaque joueur hors code du jeu.
  /^client\/(index\.html|vite\.config\.ts)$/, /^client\/public\//,
];
export const isProtectedPath = (path) => PROTECTED.some((re) => re.test(path));

// Modules de contenu : zones, quêtes, dialogues, monstres, camps et leurs modèles. Les tests du jeu en vérifient les
// invariants et la simulation en mesure l'effet : une PR qui ne touche qu'à eux peut être bien plus longue.
const CONTENT = /^(server\/(cloudflare\/)?src\/(gameplay|mobs|geography|solids-data)|client\/src\/(geography|solids-data|biomes|npc-models|mob-models))\.ts$/;

const isCode = (path) => /^(client\/src\/|server\/(.*\/)?src\/|scripts\/bots\/)/.test(path);
const isProse = (path) => /^(tests|docs)\//.test(path) || path.endsWith('.md');
const lines = (files, keep) => files.filter((f) => keep(f.filename)).reduce((n, f) => n + f.additions + f.deletions, 0);
// Une règle de jeu vit en deux copies identiques, `server/src/X.ts` et `server/cloudflare/src/X.ts` (parité contrôlée
// par la review et par les tests) : quand la PR contient les deux, seule la première est comptée. Les `index.ts`,
// propres à chaque hôte, sont protégés (règle 2) et n'arrivent jamais jusqu'au comptage.
// `geography.ts` et `solids.ts` ont une troisième copie, dans le client.
export const originalOf = (path) => path.replace(/^server\/cloudflare\/src\/|^client\/src\/(?=(geography|solids)\.ts$)/, 'server/src/');
/** Écrit par une commande depuis le décor, contrôlé par son test : ni compté, ni audité. */
export const isGenerated = (path) => /^(server|server\/cloudflare|client)\/src\/solids-data\.ts$/.test(path);
function withoutCopies(files) {
  const names = new Set(files.map((f) => f.filename));
  return files.filter((f) => !isGenerated(f.filename) && (originalOf(f.filename) === f.filename || !names.has(originalOf(f.filename))));
}
const countedLines = (files) => lines(withoutCopies(files), (p) => !isProse(p));

/** PR de contenu trop longue pour le plafond ordinaire : elle ne peut fusionner seule qu'après une simulation A/B. */
export const needsContentRun = (files) => countedLines(files) > MAX_LINES
  && files.every((f) => [f.filename, f.previous_filename ?? f.filename].every((p) => isProse(p) || CONTENT.test(p)));

/**
 * @typedef {{ filename: string, previous_filename?: string, status?: string, additions: number, deletions: number }} ChangedFile
 * @param {{
 *   files: ChangedFile[],
 *   changedFiles?: number,       // nombre de fichiers annoncé par la PR : une liste incomplète n'est pas jugée
 *   isCrossRepository?: boolean,
 *   verdict: string,             // approve | request_changes | unavailable
 *   checksGreen: boolean,        // checks requis verts sur le commit relu
 *   smokeFailed?: boolean,       // job « smoke navigateur » en échec sur le commit relu
 *   bug?: boolean,               // PR d'une issue `bug` : aucune ligne de code sans test (règle 5)
 *   balance?: { confirmed: boolean, detail?: string, regression?: boolean },  // simulation A/B (`regression` : PR de contenu) ; absente = règle 7 ignorée
 * }} pr
 * @returns {{ action: 'ignore' | 'human' | 'dev' | 'wait' | 'merge', rule: number, reason: string }}
 *   human = label `ai:revue-humaine`, aucun merge ; dev = renvoi à ai-dev ; wait = rien (le watchdog relance la review).
 *   Règles 2, 3 et 9 → human ; 5, 6 et 7 → dev ; 8 = verdict et checks (la règle 4 de l'audit n'a pas été retenue).
 */
export function decideMerge(pr) {
  // Les noms de fichiers viennent de la PR : une seule ligne, sans caractère de contrôle ni accent grave.
  const out = (action, rule, reason) => ({ action, rule, reason: reason.replace(/[\x00-\x1f\x7f`]/g, ' ').slice(0, 400) });
  const { files } = pr;
  if (pr.isCrossRepository) return out('ignore', 1, "PR venant d'un fork");

  // Un renommage compte aussi par son ancien nom : sortir un fichier d'un chemin protégé, c'est le modifier.
  const guarded = files.flatMap((f) => [f.filename, f.previous_filename ?? '']).filter(isProtectedPath);
  if (guarded.length) return out('human', 2, `chemin protégé modifié : ${[...new Set(guarded)].slice(0, 5).join(', ')}`);
  if (pr.changedFiles != null && pr.changedFiles !== files.length) {
    return out('human', 2, `liste des fichiers incomplète (${files.length} lus sur ${pr.changedFiles}) : chemins protégés non vérifiables`);
  }
  const size = countedLines(files);
  // Contenu pur : plafond relevé, si la simulation a tourné pour lui (elle est jugée par la règle 7).
  const max = needsContentRun(files) && pr.balance?.regression ? MAX_CONTENT_LINES : MAX_LINES;
  if (size > max) return out('human', 3, `${size} lignes modifiées hors tests et documentation (plafond : ${max})`);
  // Règle 9 : une PR ne fait pas passer la CI en retirant des tests (un renommage peut sortir un fichier de la suite).
  // shortcut: un test neutralisé sans retirer de ligne (`it.skip`, assertion vidée) n'est vu que par la review ; à chercher dans le diff si le cas se présente.
  const inTests = (path) => path.startsWith('tests/');
  const gone = files.find((f) => (inTests(f.filename) && f.status === 'removed') || inTests(f.previous_filename ?? ''));
  if (gone) return out('human', 9, `fichier de test supprimé ou renommé : ${gone.previous_filename ?? gone.filename}`);
  const tests = files.filter((f) => inTests(f.filename));
  const [added, removed] = [tests.reduce((n, f) => n + f.additions, 0), tests.reduce((n, f) => n + f.deletions, 0)];
  if (removed > added) return out('human', 9, `tests affaiblis : ${removed} lignes retirées pour ${added} ajoutées sous tests/`);

  const code = lines(withoutCopies(files), isCode);
  if (code > (pr.bug ? 0 : MAX_UNTESTED_LINES) && !files.some((f) => f.filename.startsWith('tests/') && f.additions > 0)) {
    return out('dev', 5, `${code} lignes de code sans aucun test : ajouter ou compléter un test dans tests/ qui couvre le changement${pr.bug ? ' (un bug corrigé a son test de non-régression)' : ''}`);
  }
  if (pr.smokeFailed && files.some((f) => f.filename.startsWith('client/'))) {
    return out('dev', 6, `la PR touche client/ et le job « ${SMOKE_CHECK} » a échoué : corriger l'erreur du navigateur`);
  }
  if (pr.balance && !pr.balance.confirmed) {
    return out('dev', 7, `la simulation A/B ne confirme pas l'effet attendu${pr.balance.detail ? ` (${pr.balance.detail})` : ''}`);
  }

  if (pr.verdict === 'unavailable') return out('wait', 8, 'review indisponible ou verdict inexploitable');
  if (pr.verdict !== 'approve') return out('dev', 8, 'la review demande des corrections');
  if (!pr.checksGreen) return out('dev', 8, 'checks requis non verts sur le commit relu');
  return out('merge', 8, 'checks requis verts sur le commit relu, review approuvée, aucun garde-fou déclenché');
}

// PR de contenu : elle ne vise aucun indicateur, elle ne doit rien casser. Une seule graine : un indicateur au bord de
// sa fourchette en sort souvent de quelques pour cent quoi qu'on change ; au-delà de 20 % de la borne, c'est la PR.
export const REGRESSION = 'regression';
const REGRESSION_SLACK = 0.2;

/**
 * Simulation A/B (règle 7) : le champ `checks` du balance.json de la base et de la tête (même scénario, même
 * graine). Confirmée si l'indicateur visé entre dans sa fourchette ou réduit de moitié au moins son écart à elle,
 * et si aucun indicateur dans sa fourchette à la base n'en sort à la tête. Cible `regression` : seulement la fin.
 * @typedef {{ id: string, path: string, value: number | null, min?: number, max?: number, ok: boolean | null }} Check
 * @param {Check[]} base
 * @param {Check[]} head
 * @param {string} target `id:chemin` du constat, tel que l'empreinte de l'issue le porte (casse ignorée)
 * @returns {{ confirmed: boolean, detail: string }}
 */
export function judgeBalance(base, head, target) {
  const key = (/** @type {Check} */ c) => `${c.id}:${c.path}`.toLowerCase();
  const before = new Map(base.map((c) => [key(c), c]));
  const gap = (/** @type {Check} */ c) => Math.round(Math.max((c.min ?? -Infinity) - Number(c.value), Number(c.value) - (c.max ?? Infinity), 0) * 1000) / 1000;
  const slack = (/** @type {Check} */ c) => (target === REGRESSION ? REGRESSION_SLACK * Number(Number(c.value) > (c.max ?? Infinity) ? c.max : c.min) : -1);
  const broken = head.filter((c) => c.ok === false && before.get(key(c))?.ok === true && gap(c) > slack(c))
    .map((c) => `${c.path} sort de sa fourchette (${before.get(key(c))?.value} → ${c.value})`);
  if (target === REGRESSION) return { confirmed: !broken.length, detail: broken.slice(0, 3).join(' ; ') || 'aucun indicateur ne sort de sa fourchette' };
  const t = head.find((c) => key(c) === String(target).toLowerCase());
  const b = t && before.get(key(t));
  let aimed;
  let reached = false;
  if (!t || t.ok === null) aimed = `indicateur visé ${target || 'inconnu'} non mesuré`;
  else {
    // Écart à la base inconnu (non mesuré, ou déjà dans la fourchette) : seule l'entrée dans la fourchette compte.
    const from = b?.ok === false ? gap(b) : null;
    reached = t.ok || (from !== null && gap(t) <= from / 2);
    aimed = `${t.path} ${b?.value ?? '?'} → ${t.value}${t.ok ? ', dans sa fourchette' : `, écart ${from ?? '?'} → ${gap(t)}${reached ? '' : ' (la moitié au moins attendue)'}`}`;
  }
  return { confirmed: reached && broken.length === 0, detail: [aimed, ...broken.slice(0, 3)].join(' ; ') };
}

/**
 * Le bot de référence (`server/src/bots.ts`, copie Cloudflare comprise) est l'instrument de mesure de la simulation :
 * une PR d'équilibrage qui le modifie changerait ce qui la juge.
 * @param {Array<{ filename: string }>} files
 */
export const touchesReferenceBot = (files) => files.some((f) => /^server\/(cloudflare\/)?src\/bots\.ts$/.test(f.filename));

/**
 * Verdict d'une review : la dernière ligne `VERDICT: …` du fichier écrit par le modèle (ou de sa dernière réponse,
 * que run-opencode.sh reprend sous conditions). Jamais son journal entier : le diff relu, que le modèle y affiche,
 * peut contenir la même ligne.
 * @returns {'approve' | 'request_changes' | 'unavailable'}
 */
export function reviewVerdict(text) {
  const last = String(text ?? '').split('\n')
    .map((line) => /^[\s*_>#-]*verdict\s*:[\s*_]*(approve|request[ _]changes)/i.exec(line)?.[1])
    .filter(Boolean).pop();
  if (!last) return 'unavailable';
  return /^approve$/i.test(last) ? 'approve' : 'request_changes';
}

/**
 * État du job de smoke sur un commit, d'après ses check runs (le plus récent fait foi).
 * @param {{ status: string, conclusion: string | null, started_at?: string }[]} runs
 * @returns {'absent' | 'pending' | 'failed' | 'ok'}
 */
export function smokeState(runs) {
  const last = [...runs].sort((a, b) => String(a.started_at).localeCompare(String(b.started_at))).pop();
  if (!last) return 'absent';
  if (last.status !== 'completed') return 'pending';
  return last.conclusion === 'failure' || last.conclusion === 'timed_out' ? 'failed' : 'ok';
}

// --- CLI ---
// merge-guard.mjs verdict <fichier de review> [fichier du commentaire à publier]
//   Écrit `verdict=` ; avec un verdict, prépare le commentaire (texte du modèle nettoyé et borné).
// merge-guard.mjs decide <PR> <verdict> <résultat des checks> <sha relu>
//   Écrit `action=`, `rule=`, `reason=` (format de $GITHUB_OUTPUT). Toute erreur d'API fait échouer : pas de merge.
//   PR simulée : BALANCE_AB = dossier des artefacts `balance-base/` et `balance-head/` de la simulation A/B,
//   BALANCE_TARGET = `id:chemin` visé, ou `regression` ; écrit aussi `balance=`. Sans BALANCE_AB, la règle 7 est ignorée.
//   BUG=true : PR d'une issue `bug`.
// merge-guard.mjs content <PR>
//   `true` si la PR est faite de modules de contenu et dépasse le plafond ordinaire : la simuler (`regression`).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, number, verdict, checks, sha] = process.argv.slice(2);
  if (cmd === 'verdict' && number) {
    let text = '';
    // Fichier absent ou démesuré : review indisponible.
    try { if (statSync(number).size <= 64 * 1024) text = readFileSync(number, 'utf8'); } catch { /* absent */ }
    const found = reviewVerdict(text);
    if (found !== 'unavailable' && verdict) {
      writeFileSync(verdict, `Review AI : **${found === 'approve' ? 'APPROVE' : 'REQUEST_CHANGES'}**\n\n${cleanText(text).trim().slice(0, 4000)}\n`);
    }
    console.log(`verdict=${found}`);
    process.exit(0);
  }
  if (!/^\d+$/.test(number ?? '') || (cmd !== 'content' && (cmd !== 'decide' || !/^[0-9a-f]{40}$/.test(sha ?? '')))) {
    console.error('usage : merge-guard.mjs verdict <fichier> [commentaire] | content <PR> | decide <PR> <verdict> <success|failure|skipped> <sha>');
    process.exit(2);
  }
  const repo = process.env.GITHUB_REPOSITORY;
  const gh = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  /** @type {ChangedFile[]} */
  const files = [];
  for (let page = 1; page <= 30; page++) { // l'API s'arrête à 3 000 fichiers ; au-delà, `changedFiles` fait refuser
    const batch = gh(`repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`);
    files.push(...batch);
    if (batch.length < 100) break;
  }
  if (cmd === 'content') {
    console.log(String(needsContentRun(files)));
    process.exit(0);
  }
  const pull = gh(`repos/${repo}/pulls/${number}`);
  // Le smoke n'est pas un check requis : on n'attend sa fin (5 min au plus) que si la PR touche le client.
  let smoke = 'absent';
  if (files.some((f) => f.filename.startsWith('client/'))) {
    const deadline = Date.now() + Number(process.env.SMOKE_WAIT_S ?? 300) * 1000;
    for (;;) {
      smoke = smokeState(gh(`repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(SMOKE_CHECK)}&per_page=100`).check_runs);
      if (smoke !== 'pending' || Date.now() >= deadline) break;
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
  // Simulation A/B : un artefact absent ou illisible (job en échec, expiré) ne confirme rien.
  let balance;
  if (process.env.BALANCE_AB) {
    const checksOf = (side) => {
      try {
        const file = join(process.env.BALANCE_AB ?? '', `balance-${side}`, 'balance.json');
        const list = statSync(file).size <= 4 * 1024 * 1024 ? JSON.parse(readFileSync(file, 'utf8')).checks : null;
        return Array.isArray(list) ? list : null;
      } catch { return null; }
    };
    const [base, head] = [checksOf('base'), checksOf('head')];
    balance = touchesReferenceBot(files) ? { confirmed: false, detail: 'la PR modifie le bot de référence (server/src/bots.ts), qui sert de mesure : la simulation ne peut pas la juger' }
      : base && head ? judgeBalance(base, head, process.env.BALANCE_TARGET ?? '')
      : { confirmed: false, detail: `simulation A/B sans résultat : ${[base ? '' : 'base', head ? '' : 'tête'].filter(Boolean).join(' et ')}` };
  }
  const d = decideMerge({
    files,
    changedFiles: pull.changed_files,
    isCrossRepository: pull.head.repo?.full_name !== pull.base.repo.full_name,
    verdict,
    checksGreen: checks === 'success',
    smokeFailed: smoke === 'failed',
    bug: process.env.BUG === 'true',
    balance: balance && { ...balance, regression: process.env.BALANCE_TARGET === REGRESSION },
  });
  console.log(`action=${d.action}\nrule=${d.rule}\nreason=${d.reason}`);
  if (balance) console.log(`balance=${balance.confirmed ? 'confirmée' : 'non confirmée'} : ${balance.detail.replace(/[\x00-\x1f\x7f`]/g, ' ').slice(0, 400)}`);
}
