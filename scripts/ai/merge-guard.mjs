// Garde-fous d'auto-merge : la review d'un modèle gratuit ne porte pas à elle seule la sécurité
// du merge. `decideMerge` est pure ; ai-review lui donne des faits lus par l'API GitHub (jamais
// la sortie de l'agent) et applique sa décision. Règles numérotées comme dans docs/AI_PIPELINE.md.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { cleanText } from './trust.mjs';

export const MAX_LINES = 200; // lignes modifiées hors tests/**, docs/** et *.md (règle 3)
export const MAX_UNTESTED_LINES = 10; // lignes de code acceptées sans aucun test (règle 5)
export const SMOKE_CHECK = 'smoke navigateur (non bloquant)';

const PROTECTED = [
  // Ce qui fait tourner, configure, déploie ou surveille le pipeline : un agent ne modifie pas seul ce qui le garde.
  /^\.github\//, /^scripts\/ai\//, /^\.opencode\//, /^opencode\.json$/, /^AGENTS\.md$/, /^CLAUDE\.md$/,
  /(^|\/)package(-lock)?\.json$/, /(^|\/)tsconfig[^/]*\.json$/, /(^|\/)vitest\.config\.\w+$/,
  /^server\/cloudflare\/wrangler\.toml$/, /^server\/Dockerfile/, /^deploy\//,
  /^tests\/pipeline/, /^scripts\/test-server-ci\.mjs$/, /^scripts\/bots\/(triage-helper\.mjs|balance-targets\.json)$/,
  // Les juges : ce qui teste ou mesure une PR ne peut pas être modifié par elle (smoke : règle 6 ; simulation : règle 7).
  /^scripts\/smoke-browser\.mjs$/, /^tests\/(server-ws\.mjs|parity\.test\.ts|balance\.test\.ts)$/, /^server\/src\/sim\.ts$/,
  // Les hôtes : aucune règle de jeu n'y a sa place, et une erreur y coupe la production ou fait sauter le quota gratuit.
  /^server\/src\/(server|index)\.ts$/, /^server\/cloudflare\/src\/(index|lifecycle)\.ts$/,
  // Ce qui part dans le navigateur de chaque joueur hors code du jeu.
  /^client\/(index\.html|vite\.config\.ts)$/, /^client\/public\//,
];
export const isProtectedPath = (path) => PROTECTED.some((re) => re.test(path));

const isCode = (path) => /^(client\/src\/|server\/(.*\/)?src\/|scripts\/bots\/)/.test(path);
const isProse = (path) => /^(tests|docs)\//.test(path) || path.endsWith('.md');
const lines = (files, keep) => files.filter((f) => keep(f.filename)).reduce((n, f) => n + f.additions + f.deletions, 0);
// Une règle de jeu vit en deux copies identiques, `server/src/X.ts` et `server/cloudflare/src/X.ts` (parité contrôlée
// par la review et par les tests) : quand la PR contient les deux, seule la première est comptée. Les `index.ts`,
// propres à chaque hôte, sont protégés (règle 2) et n'arrivent jamais jusqu'au comptage.
function withoutCopies(files) {
  const names = new Set(files.map((f) => f.filename));
  return files.filter((f) => !(f.filename.startsWith('server/cloudflare/src/') && names.has(f.filename.replace('server/cloudflare/src/', 'server/src/'))));
}

/**
 * @typedef {{ filename: string, previous_filename?: string, status?: string, additions: number, deletions: number }} ChangedFile
 * @param {{
 *   files: ChangedFile[],
 *   changedFiles?: number,       // nombre de fichiers annoncé par la PR : une liste incomplète n'est pas jugée
 *   isCrossRepository?: boolean,
 *   verdict: string,             // approve | request_changes | unavailable
 *   checksGreen: boolean,        // checks requis verts sur le commit relu
 *   smokeFailed?: boolean,       // job « smoke navigateur » en échec sur le commit relu
 *   balance?: { confirmed: boolean, detail?: string },  // simulation A/B d'une PR d'équilibrage ; absente = règle 7 ignorée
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
  const counted = withoutCopies(files);
  const size = lines(counted, (p) => !isProse(p));
  if (size > MAX_LINES) return out('human', 3, `${size} lignes modifiées hors tests et documentation (plafond : ${MAX_LINES})`);
  // Règle 9 : une PR ne fait pas passer la CI en retirant des tests (un renommage peut sortir un fichier de la suite).
  // shortcut: un test neutralisé sans retirer de ligne (`it.skip`, assertion vidée) n'est vu que par la review ; à chercher dans le diff si le cas se présente.
  const inTests = (path) => path.startsWith('tests/');
  const gone = files.find((f) => (inTests(f.filename) && f.status === 'removed') || inTests(f.previous_filename ?? ''));
  if (gone) return out('human', 9, `fichier de test supprimé ou renommé : ${gone.previous_filename ?? gone.filename}`);
  const tests = files.filter((f) => inTests(f.filename));
  const [added, removed] = [tests.reduce((n, f) => n + f.additions, 0), tests.reduce((n, f) => n + f.deletions, 0)];
  if (removed > added) return out('human', 9, `tests affaiblis : ${removed} lignes retirées pour ${added} ajoutées sous tests/`);

  const code = lines(counted, isCode);
  if (code > MAX_UNTESTED_LINES && !files.some((f) => f.filename.startsWith('tests/') && f.additions > 0)) {
    return out('dev', 5, `${code} lignes de code sans aucun test : ajouter ou compléter un test dans tests/ qui couvre le changement`);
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
  if (cmd !== 'decide' || !/^\d+$/.test(number ?? '') || !/^[0-9a-f]{40}$/.test(sha ?? '')) {
    console.error('usage : merge-guard.mjs verdict <fichier> [commentaire] | decide <PR> <verdict> <success|failure|skipped> <sha>');
    process.exit(2);
  }
  const repo = process.env.GITHUB_REPOSITORY;
  const gh = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  const pull = gh(`repos/${repo}/pulls/${number}`);
  /** @type {ChangedFile[]} */
  const files = [];
  for (let page = 1; page <= 30; page++) { // l'API s'arrête à 3 000 fichiers ; au-delà, `changedFiles` fait refuser
    const batch = gh(`repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`);
    files.push(...batch);
    if (batch.length < 100) break;
  }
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
  const d = decideMerge({
    files,
    changedFiles: pull.changed_files,
    isCrossRepository: pull.head.repo?.full_name !== pull.base.repo.full_name,
    verdict,
    checksGreen: checks === 'success',
    smokeFailed: smoke === 'failed',
  });
  console.log(`action=${d.action}\nrule=${d.rule}\nreason=${d.reason}`);
}
