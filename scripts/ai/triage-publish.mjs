#!/usr/bin/env node
// Publication du triage (docs/AI_PIPELINE.md) : le modèle propose, le code décide.
// - `computeFindings` : constats tirés du rapport par calcul, sans modèle (session plantée,
//   anomalies critiques nouvelles, indicateurs de la simulation hors fourchette). Le triage
//   produit donc des issues même quand tous les modèles sont à sec.
// - `planIssues` : fonction pure qui valide, dédoublonne, plafonne et classe. Elle reçoit les
//   constats calculés (dont ceux de la simulation : classe `equilibrage`, jamais proposée par
//   le modèle) et les propositions du modèle, lues comme des données.
// - `check-research-output` (job sans jeton) : fait des fichiers Markdown de la recherche une liste de
//   propositions valides, et rejoue le test de chaque bug : un bug qui ne se reproduit pas n'est pas un bug.
// - CLI : seul endroit qui écrit sur GitHub, par `gh` et des tableaux d'arguments (aucun shell).
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isGenerated, isProtectedPath, originalOf } from './merge-guard.mjs';
import { apiAll, cleanText, isTrusted } from './trust.mjs';

export const CAPS = { bug: 4, equilibrage: 2, contenu: 1, extension: 1, innovation: 1 }; // par exécution
export const INNOVATION_COOLDOWN_MS = 12 * 3_600_000;
export const EXTENSION_COOLDOWN_MS = 20 * 3_600_000; // une par jour, sans attendre l'heure exacte de la veille
export const MAX_OPEN_EXTENSIONS = 3; // en cours de développement ou de relecture ; les autres classes continuent
export const REFUSED_MEMORY_MS = 30 * 24 * 3_600_000;
// Une issue porte `ai:candidate` et exactement un label de classe ; `ai:dev` pour toutes sauf l'innovation.
export const CLASS_LABEL = { bug: 'bug', equilibrage: 'equilibrage', contenu: 'contenu', extension: 'extension', innovation: 'ai:amelioration' };
const SOURCE_HOSTS = new Set(['oldschool.runescape.wiki', 'en.wikipedia.org', 'bg3.wiki']);
// Décision du propriétaire, à ne plus reproposer : le boss mondial (Titan). Boss de zone et élites sont bienvenus.
const REFUSED_TITLES = [/\btitan\b/i, /\bboss\s+(mondial|du monde)/i, /\bworld\s*boss\b/i, /activ\w*\s+(le|du)\s+boss\b/i];
// Fiche d'une extension : sans ces sections, l'agent de développement improvise.
const FICHE_SECTIONS = ['Intention', 'Histoire', 'Déroulé', 'Données', 'Textes', 'Étapes'];
export const FICHE_CHARS = [3000, 40_000]; // GitHub refuse un corps de plus de 65 536 caractères
// Panne d'hébergement (endpoint injoignable, quota) : aucun correctif de code à demander à un agent.
const HOSTING_TYPES = new Set(['endpoint_unreachable']);
const MAX_OUTPUT_BYTES = 256 * 1024;

/** @typedef {{ kind: string, title: string, body: string, fingerprint?: string, files?: string[], sources?: string[], ids?: string[] }} Item */
/** @typedef {{ number: number, title: string, body?: string | null, state: string, state_reason?: string | null, labels?: { name: string }[], created_at: string, closed_at?: string | null }} Existing */

const normFp = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N} _.:#@/()=,+-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
/** Empreinte portée par le corps d'une issue (`<!-- fp:… -->`), ou chaîne vide. */
export const fingerprintOf = (body) => normFp(/<!--\s*fp:(.*?)\s*-->/.exec(String(body ?? ''))?.[1]);
/** Thème de la directive du jour, noté par ce programme dans le corps d'une extension (`<!-- theme:chaine:marais -->`). */
export function themeOf(body) {
  const m = /<!--\s*theme:([a-z]+):([\w.,-]+)\s*-->/.exec(String(body ?? ''));
  return m && { theme: m[1], target: m[2] };
}

// Mots sans poids dans un titre : préfixes du pipeline et mots-outils de quatre lettres ou plus.
const GENERIC_WORDS = new Set(['amelioration', 'systeme', 'anomalie', 'critique', 'avec', 'pour', 'dans', 'sans', 'sous', 'plus', 'depuis', 'pendant', 'entre', 'lors', 'cette', 'tous']);
const titleWords = (title) => new Set(String(title).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .split(/[^a-z0-9_]+/).filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w)));
/** Deux titres sont trop proches quand 60 % des mots significatifs du plus court sont dans l'autre. */
export function similarTitles(a, b) {
  const [x, y] = [titleWords(a), titleWords(b)];
  const min = Math.min(x.size, y.size);
  return min > 0 && [...x].filter((w) => y.has(w)).length / min >= 0.6;
}

const inlineCode = (text, max) => `\`${cleanText(text).replace(/[`\s]+/g, ' ').trim().slice(0, max)}\``;

/**
 * Constats par calcul, à partir du `summary.json` d'un rapport de bots.
 * @returns {Item[]}
 */
export function computeFindings(summary, reportName = '') {
  // Monde en pause ou quota épuisé : état connu, ni anomalie ni fausse alerte.
  if (!summary || typeof summary !== 'object' || summary.paused || summary.quotaExhausted) return [];
  /** @type {Item[]} */
  const findings = [];
  const fence = (text) => `\`\`\`\n${cleanText(text).replace(/`{3,}/g, "'''").slice(-3000)}\n\`\`\``;

  // 1. Session de playtest plantée : sans elle, aucun parcours de jeu n'est vérifié ce jour-là.
  if (summary.mode !== 'collect' && (summary.status === 'killed' || summary.status === 'error')) {
    const trace = String(summary.fatal ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
    // La cause sert d'empreinte : la ligne d'erreur, jamais la première ligne d'un rapport `killed` (elle cite l'URL du run).
    const cause = (trace.find((l) => /\b\w*(Error|Exception)\b/.test(l)) ?? (summary.status === 'error' ? trace[0] : '') ?? '').slice(0, 120)
      || "session interrompue sans message d'erreur";
    findings.push({
      kind: 'bug',
      title: `Session de playtest plantée : ${cause}`.slice(0, 90),
      fingerprint: `playtest:${cause.replace(/\d+/g, '#')}`,
      files: ['scripts/bots/run.mjs'],
      body: [
        '## Constat',
        `La session de playtest \`${reportName}\` s'est terminée avec le statut \`${summary.status}\` : aucun parcours de jeu n'a été vérifié, et le triage quotidien repose sur cette session.`,
        '',
        '## Erreur (dernières lignes)',
        fence(trace.slice(-30).join('\n') || 'aucune sortie d\'erreur gardée'),
        '',
        '## Fichiers suspects',
        '- `scripts/bots/run.mjs` (script de la session) et le module du serveur cité par la trace.',
        '',
        "## Critères d'acceptation",
        '- `BOT_DURATION_MS=20000 npm run bots` se termine avec le statut `ok`.',
        '- Un test vitest couvre la cause, pour qu\'elle ne revienne pas.',
      ].join('\n'),
    });
  }

  // 2. Anomalies critiques, nouvelles depuis le rapport précédent quand la comparaison existe (collecte).
  //    Une issue par TYPE d'anomalie : l'empreinte d'origine varie selon le bot et le détail.
  const fresh = Array.isArray(summary.delta?.newAnomalies) ? new Set(summary.delta.newAnomalies) : null;
  /** @type {Map<string, any[]>} */
  const byType = new Map();
  for (const a of summary.anomalies ?? []) {
    const type = String(a.type ?? '').replace(/^ingame:/, '');
    if (a.severity !== 'critical' || HOSTING_TYPES.has(type) || (fresh && !fresh.has(a.fingerprint))) continue;
    byType.set(type, [...(byType.get(type) ?? []), a]);
  }
  const total = (list) => list.reduce((n, a) => n + (a.count ?? 1), 0);
  for (const [type, list] of [...byType].sort((a, b) => total(b[1]) - total(a[1]))) {
    const files = [...new Set(list.flatMap((a) => a.suggestedFiles ?? []))].slice(0, 6);
    findings.push({
      kind: 'bug',
      title: `Anomalie critique ${type} : ${String(list[0].detail ?? '').replace(/\s+/g, ' ')}`.slice(0, 90),
      fingerprint: `anomalie:${type}`,
      files,
      body: [
        '## Constat',
        `Le rapport de bots \`${reportName}\` (mode \`${summary.mode}\`) relève l'anomalie critique \`${type}\` : ${total(list)} occurrence(s).`,
        '',
        ...list.slice(0, 8).map((a) => `- ×${a.count ?? 1}${a.bot ? ` (${inlineCode(a.bot, 30)})` : ''} : ${inlineCode(a.detail ?? '', 300)}`),
        '',
        '## Fichiers suspects',
        ...(files.length ? files.map((f) => `- \`${f}\``) : ['- à déterminer']),
        '',
        "## Critères d'acceptation",
        `- L'anomalie \`${type}\` n'apparaît plus dans le rapport d'une session de playtest (\`npm run bots\`).`,
        '- Un test vitest reproduit le cas et passe avec le correctif (règle identique côté Node et Cloudflare).',
      ].join('\n'),
    });
  }

  // 3. Équilibrage : un indicateur de la simulation hors fourchette (`balanceFindings` par scénario,
  //    scripts/bots/triage-helper.mjs). L'empreinte ne porte pas la valeur : le même constat, d'un jour à l'autre,
  //    reste une seule issue. Une ligne sans constante à bouger (conséquence d'un autre indicateur, blocage)
  //    n'est pas un réglage : digest seulement.
  const balance = summary.balanceFindings && typeof summary.balanceFindings === 'object' ? Object.values(summary.balanceFindings) : [];
  for (const f of balance.flatMap((list) => (Array.isArray(list) ? list : []))) {
    if (!f?.id || !f.path || /^aucune\b/.test(String(f.constant))) continue;
    findings.push({
      kind: 'equilibrage',
      title: `Équilibrage : ${f.path} = ${f.value} (fourchette ${f.range})`.slice(0, 90),
      fingerprint: `equilibrage:${f.id}:${f.path}`,
      body: [
        '## Constat',
        `La simulation d'équilibrage du rapport \`${reportName}\` (scénario \`${f.scenario}\`, vrai moteur, graine fixe) mesure « ${f.label} » hors de sa fourchette :`,
        `- indicateur : \`${f.path}\` (ligne \`${f.id}\` de \`scripts/bots/balance-targets.json\`) ;`,
        `- valeur mesurée : **${f.value}** ; fourchette : ${f.range}.`,
        '',
        '## Réglage',
        `- Constante : ${f.constant}.`,
        `- Pas : ${f.step}.`,
        "- UNE constante, d'UN pas. Ni la politique du bot de référence (`server/src/bots.ts`), ni les fourchettes, ni la simulation. Règle modifiée dans `server/src`, puis recopiée telle quelle dans `server/cloudflare/src`.",
        '',
        '## Reproduire',
        `\`${f.command}\` : la sortie liste les indicateurs hors cible. Essai rapide, plus bruité : \`npm run sim -- --worlds 2 --hours 2\`.`,
        '',
        "## Critères d'acceptation",
        `- Simulation A/B de la revue (même scénario, même graine, base et tête de la PR) : \`${f.path}\` entre dans sa fourchette ou s'en rapproche d'au moins la moitié de l'écart, et aucun indicateur dans sa fourchette n'en sort.`,
        '- Tests vitest et `docs/GAMEPLAY.md` à jour avec la nouvelle valeur.',
      ].join('\n'),
    });
  }
  return findings;
}

/**
 * Le modèle est inutile sur une collecte saine quand une innovation vient d'être proposée (moins de 12 h).
 * Jamais de court-circuit sur un playtest, une anomalie, un forçage ou un rapport illisible ; le nombre
 * d'innovations en attente de décision ne compte pas (c'est ce plafond qui avait éteint le pipeline).
 */
export function skipModel(summary, { force = false, recentInnovations = 0 } = {}) {
  if (force || !summary || typeof summary !== 'object') return false;
  return (summary.mode ?? 'collect') === 'collect' && summary.needsAiTriage !== true && !(summary.anomalyCount > 0) && recentInnovations >= 1;
}

/** Motif pour lequel aucune extension n'est proposée aujourd'hui, ou chaîne vide. `extensions` = issues de cette classe. */
export function extensionHold(extensions, nowMs = Date.now()) {
  const recent = extensions.find((i) => nowMs - Date.parse(i.created_at) < EXTENSION_COOLDOWN_MS);
  if (recent) return `une extension a déjà été proposée il y a moins de 20 h (#${recent.number})`;
  // Une issue bloquée n'avance plus : elle ne doit pas éteindre les suivantes.
  const open = extensions.filter((i) => i.state === 'open' && !(i.labels ?? []).some((l) => l.name === 'ai:blocked'));
  return open.length >= MAX_OPEN_EXTENSIONS ? `${open.length} extensions déjà en cours (${open.map((i) => `#${i.number}`).join(', ')})` : '';
}

/** Ce qui manque à une fiche d'extension pour être développée sans rien inventer, ou chaîne vide. */
function ficheProblem(ids, body, taken) {
  if (body.length < FICHE_CHARS[0]) return `fiche de ${body.length} caractères (${FICHE_CHARS[0]} au moins) : données et textes complets attendus`;
  const missing = FICHE_SECTIONS.filter((s) => !new RegExp(`^##+ .*${s}`, 'im').test(body));
  if (missing.length) return `sections absentes de la fiche : ${missing.join(', ')}`;
  const hole = /(?<!\p{L})(TODO|TBD|à (?:définir|compléter|préciser))(?!\p{L})/iu.exec(body);
  if (hole) return `fiche inachevée : « ${hole[1]} »`;
  if (!ids) return 'ligne « Identifiants : » absente (`aucun` si la fiche n\'en crée pas)';
  const odd = ids.filter((i) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(i));
  if (odd.length) return `identifiants hors format (minuscules et tirets) : ${odd.join(', ')}`;
  const clash = ids.filter((i) => taken.has(i));
  if (clash.length) return `identifiants déjà pris dans le jeu : ${clash.join(', ')}`;
  const idle = ids.filter((i) => body.split(i).length < 3);
  return idle.length ? `identifiants annoncés mais jamais décrits : ${idle.join(', ')}` : '';
}

/** Valide une proposition du modèle. Renvoie l'item nettoyé, ou le motif du rejet. */
function validateProposal(p, taken) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'proposition illisible';
  if (!['bug', 'contenu', 'extension', 'innovation'].includes(p.kind)) return `classe inconnue ou réservée au calcul : ${String(p.kind).slice(0, 30)}`;
  if (typeof p.title !== 'string' || typeof p.body !== 'string') return 'titre ou corps manquant';
  const title = cleanText(p.title).replace(/\s+/g, ' ').trim();
  if (title.length < 8 || title.length > 90) return `titre de ${title.length} caractères (8 à 90 attendus)`;
  const max = p.kind === 'extension' ? FICHE_CHARS[1] : 6000;
  if (p.body.length > max) return `corps de ${p.body.length} caractères (${max.toLocaleString('fr-FR').replace(/\s/g, ' ')} au plus)`;
  const body = cleanText(p.body).trim();
  if (!/crit[èe]res d['’]acceptation/i.test(body)) return "section « Critères d'acceptation » absente";
  if (REFUSED_TITLES.some((re) => re.test(title))) return 'sujet écarté par une décision du propriétaire';
  // Un constat de la simulation est complet : repris sous une autre classe, il échapperait à la simulation A/B de la revue.
  if (normFp(p.fingerprint).startsWith('equilibrage:')) return 'empreinte réservée aux constats de la simulation';
  const strings = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : []);
  const problem = p.kind === 'extension' ? ficheProblem(Array.isArray(p.ids) ? strings(p.ids) : null, body, taken) : '';
  if (problem) return problem;
  const files = strings(p.files).filter((f) => /^[\w./-]{1,120}$/.test(f)).slice(0, 12);
  const sources = strings(p.sources).filter((s) => {
    try { const u = new URL(s); return u.protocol === 'https:' && SOURCE_HOSTS.has(u.hostname); } catch { return false; }
  }).slice(0, 5);
  let kind = p.kind;
  // L'annonce du modèle n'est qu'une proposition. Ce qui touche le protocole ou un chemin protégé, et un contenu de
  // plus de 3 fichiers de code (copies non comptées), est une innovation (décision humaine, sources exigées).
  const code = [...new Set(files.filter((f) => /^(client|server)\//.test(f) && !isGenerated(f)).map(originalOf))];
  const major = code.some((f) => f.endsWith('protocol.ts')) || (kind === 'contenu' ? code.length > 3 : files.some(isProtectedPath));
  if (['contenu', 'extension'].includes(kind) && major) kind = 'innovation';
  if (kind === 'innovation' && sources.length === 0) {
    return `${p.kind === kind ? '' : `${p.kind} reclassé en innovation (protocole, chemin protégé ou trop de fichiers de code) ; `}innovation sans source sur un hôte autorisé (${[...SOURCE_HOSTS].join(', ')})`;
  }
  return { kind, title, body, fingerprint: typeof p.fingerprint === 'string' ? p.fingerprint : '', files, sources };
}

/**
 * Décide des issues à créer. Fonction pure.
 * @param {{ findings?: Item[], proposals?: unknown, existing?: Existing[], reportName?: string, nowMs?: number, taken?: Set<string>, theme?: string }} input
 *   `proposals` = contenu de `triage-output.json` (`{ issues: [...] }`), non fiable ; `existing` = issues du dépôt
 *   (ouvertes, et fermées récemment), d'auteurs de confiance ; `taken` = identifiants du jeu ; `theme` = directive du jour.
 * @returns {{ create: { kind: string, title: string, body: string, labels: string[], dev: boolean, fingerprint: string, computed: boolean }[], rejected: { title: string, reason: string }[] }}
 */
export function planIssues({ findings = [], proposals = null, existing = [], reportName = '', nowMs = Date.now(), taken = new Set(), theme = '' }) {
  /** @type {ReturnType<typeof planIssues>['create']} */
  const create = [];
  /** @type {{ title: string, reason: string }[]} */
  const rejected = [];
  const count = { bug: 0, equilibrage: 0, contenu: 0, extension: 0, innovation: 0 };
  const labels = (i) => (i.labels ?? []).map((l) => l.name);
  const open = existing.filter((i) => i.state === 'open');
  const refused = existing.filter((i) => i.state === 'closed' && i.state_reason === 'not_planned' && nowMs - Date.parse(i.closed_at ?? '') < REFUSED_MEMORY_MS);
  const hold = extensionHold(existing.filter((i) => labels(i).includes('extension')), nowMs);
  const recentInnovation = existing.find((i) => labels(i).includes('ai:amelioration') && nowMs - Date.parse(i.created_at) < INNOVATION_COOLDOWN_MS);

  const FOOTER = /\n\n---\n[^\n]*$/; // dernière ligne du corps : origine, rapport et classe
  const consider = (/** @type {Item} */ raw, computed) => {
    const item = { ...raw, title: cleanText(raw.title).replace(/[`\s]+/g, ' ').trim().slice(0, 90) };
    const fingerprint = normFp(item.fingerprint) || normFp(item.title);
    const reject = (reason) => rejected.push({ title: item.title, reason });
    // Le modèle peut analyser la cause d'un constat calculé : même empreinte → son texte complète l'issue du constat
    // (une seule analyse : le corps d'une issue est borné par GitHub).
    const planned = create.find((c) => c.fingerprint === fingerprint);
    if (planned && planned.computed && !computed && item.kind === 'bug' && !planned.body.includes('\n## Analyse du modèle\n')) {
      planned.body = planned.body.replace(FOOTER, `\n\n## Analyse du modèle\n${item.body.replace(/\$/g, '$$$$')}$&`);
      return;
    }
    const tracked = open.find((i) => fingerprintOf(i.body) === fingerprint);
    if (tracked) return reject(`déjà suivie par #${tracked.number} (même empreinte)`);
    const declined = refused.find((i) => fingerprintOf(i.body) === fingerprint);
    if (declined) return reject(`refusée il y a moins de 30 jours (#${declined.number})`);
    // Titre proche : seulement pour le modèle (titres libres, empreintes peu fiables). Les titres des constats
    // calculés suivent un gabarit et se ressemblent tous : leur empreinte, exacte, suffit.
    const close = computed ? undefined : open.find((i) => similarTitles(i.title, item.title));
    if (close) return reject(`titre trop proche de #${close.number}`);
    if (planned || (!computed && create.some((c) => similarTitles(c.title, item.title)))) return reject('doublon dans cette exécution');
    if (item.kind === 'innovation' && recentInnovation) return reject(`une innovation a déjà été proposée il y a moins de 12 h (#${recentInnovation.number})`);
    if (item.kind === 'extension' && hold) return reject(hold);
    if (count[item.kind] >= CAPS[item.kind]) return reject(`plafond de ${CAPS[item.kind]} « ${item.kind} » par exécution atteint`);
    count[item.kind] += 1;
    const dev = item.kind !== 'innovation';
    create.push({
      kind: item.kind,
      title: item.title,
      fingerprint,
      computed,
      dev,
      labels: ['ai:candidate', CLASS_LABEL[item.kind], ...(dev ? ['ai:dev'] : [])],
      body: [
        `<!-- fp:${fingerprint} -->`,
        ...(item.kind === 'extension' && theme ? [`<!-- theme:${theme} -->`] : []),
        '',
        item.body,
        ...(item.sources?.length ? ['', '## Sources', ...item.sources.map((s) => `- ${s}`)] : []),
        '',
        '---',
        `${computed ? 'Constat calculé' : 'Proposition du modèle'}${reportName ? ` · rapport \`${reportName}\`` : ''} · classe \`${item.kind}\``,
      ].join('\n'),
    });
  };

  for (const f of findings) {
    if (f && CLASS_LABEL[f.kind] && typeof f.title === 'string' && typeof f.body === 'string') consider(f, true);
  }
  if (proposals != null) {
    const list = /** @type {any} */ (proposals)?.issues;
    if (!Array.isArray(list)) rejected.push({ title: '(sortie du modèle)', reason: 'JSON non conforme : `{ "issues": [...] }` attendu' });
    else {
      for (const p of list.slice(0, 12)) {
        const valid = validateProposal(p, taken);
        if (typeof valid === 'string') rejected.push({ title: cleanText(String(p?.title ?? '(sans titre)')).slice(0, 90), reason: valid });
        else consider(valid, false);
      }
    }
  }
  return { create, rejected };
}

/**
 * Proposition écrite en Markdown (recherche) : `# Titre`, des lignes `Identifiants :`, `Fichiers :`, `Sources :`
 * (valeurs entre accents graves, ou URL), puis les sections.
 */
export function parseProposal(text, kind) {
  const values = (key) => {
    const line = new RegExp(`^[-*]?\\s*${key}\\s*:(.*)$`, 'im').exec(text)?.[1];
    return line === undefined ? undefined : [...line.matchAll(/`([^`]+)`|(https:[^\s,)]+)/g)].map((m) => m[1] ?? m[2]);
  };
  return {
    kind, title: /^#\s+(.+)$/m.exec(text)?.[1] ?? '', body: text.replace(/^#\s+.+$/m, '').trim(),
    files: values('Fichiers') ?? [], sources: values('Sources') ?? [], ids: values('Identifiants'),
  };
}

/**
 * Rejoue le test d'un bug sur le code actuel (job sans jeton). Il doit échouer par une assertion : un import raté ou
 * un test vert ne prouvent rien. Renvoie `{ proof }`, ou `{ problem }`.
 */
function replayBug(body) {
  if (!/[\w./-]+\.(ts|mjs):\d+/.test(body)) return { problem: 'aucun emplacement `fichier:ligne`' };
  const test = [...body.matchAll(/```(?:ts|typescript)\n([\s\S]*?)\n```/g)].map((m) => m[1]).find((code) => /from ['"]vitest['"]/.test(code));
  if (!test) return { problem: "aucun test vitest complet (imports compris) dans un bloc ```ts" };
  const [file, out] = ['tests/audit-preuve.test.ts', join(mkdtempSync(join(tmpdir(), 'preuve-')), 'out.json')];
  writeFileSync(file, `${test}\n`);
  try {
    execFileSync('npx', ['vitest', 'run', file, '--reporter=json', `--outputFile=${out}`], { stdio: 'ignore', timeout: 120_000 });
  } catch { /* un échec est justement attendu : c'est le rapport qui dit lequel */ } finally { rmSync(file, { force: true }); }
  let results = [];
  try { results = JSON.parse(readFileSync(out, 'utf8')).testResults.flatMap((r) => r.assertionResults); } catch { /* vitest n'a rien rendu */ }
  const proof = results.filter((r) => r.status === 'failed').map((r) => String(r.failureMessages?.[0] ?? '').split('\n')[0]).find((m) => m.startsWith('AssertionError'));
  if (proof) return { proof };
  return { problem: results.length ? 'son test ne prouve rien : il passe, ou échoue sans assertion' : "son test ne s'exécute pas" };
}

// --- CLI ---
// triage-publish.mjs skip-model <summary.json> <forcé : true|false> <innovations et extensions de moins de 12 h>  → true | false
// triage-publish.mjs findings <summary.json> <rapport>                         → constats calculés, en Markdown (pour le bundle)
// triage-publish.mjs check-research-output <sortie.json>                       → `propositions/*.md` validées (classe : PROPOSAL_KIND)
// triage-publish.mjs publish <summary.json> <rapport> <sortie.json>…           → crée les issues (DRY_RUN=true : affiche seulement)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, summaryPath = '', reportName = '', ...outputs] = process.argv.slice(2);
  const readJson = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
  // Identifiants du jeu, lus seulement si une extension est proposée.
  const takenBy = async (list) => {
    if (!list.some((p) => p?.kind === 'extension')) return new Set();
    const { loadGame, takenIds } = await import('./directive.mjs');
    return new Set(Object.values(takenIds(await loadGame())).flat().map(([id]) => id));
  };
  if (cmd === 'check-research-output') {
    // Pas d'appel à GitHub : dédoublonnage et publication restent dans le job publish.
    const names = existsSync('propositions') ? readdirSync('propositions').filter((f) => f.endsWith('.md')).sort() : [];
    const drafts = names.filter((f) => f !== 'rien.md').slice(0, 4);
    const kind = process.env.PROPOSAL_KIND === 'bug' ? 'bug' : 'extension';
    const taken = await takenBy([{ kind }]);
    const issues = [];
    for (const name of drafts) {
      const path = join('propositions', name);
      const file = lstatSync(path);
      const item = parseProposal(file.isFile() && file.size <= MAX_OUTPUT_BYTES ? readFileSync(path, 'utf8') : '', kind);
      const { rejected } = planIssues({ proposals: { issues: [item] }, taken });
      const replay = kind === 'bug' && !rejected.length ? replayBug(item.body) : {};
      const problem = rejected[0]?.reason ?? replay.problem;
      console.log(problem ? `✗ ${path} : ${problem}` : `✔ ${path}`);
      if (problem) continue;
      if (replay.proof) item.body += `\n\n> Rejoué par le programme sur le code actuel, ce test échoue bien : ${inlineCode(replay.proof, 300)}`;
      issues.push(item);
    }
    // `rien.md` seul : le modèle a cherché et n'a rien trouvé de solide. Aucun fichier : il n'a pas travaillé.
    if (!issues.length && (drafts.length || !names.length)) {
      if (!names.length) console.log('✗ aucun fichier dans propositions/');
      process.exit(1);
    }
    writeFileSync(summaryPath, JSON.stringify({ issues }));
    process.exit(0);
  }

  const findings = computeFindings(readJson(summaryPath), reportName);
  if (cmd === 'skip-model') {
    console.log(String(skipModel(readJson(summaryPath), { force: reportName === 'true', recentInnovations: Number(outputs[0]) || 0 })));
  } else if (cmd === 'findings') {
    console.log(findings.length ? findings.map((f) => `- [${f.kind}] fingerprint \`${f.fingerprint}\` — ${f.title}`).join('\n') : '- aucun');
  } else if (cmd === 'publish') {
    const dryRun = process.env.DRY_RUN === 'true';
    const repo = `repos/${process.env.GITHUB_REPOSITORY}`;
    // Sorties du modèle : des fichiers de données, bornés en taille ; absents = modèle indisponible ou court-circuité.
    const read = outputs.filter((path) => existsSync(path)).map((path) => (statSync(path).size <= MAX_OUTPUT_BYTES ? readJson(path)?.issues : null));
    const proposals = read.length ? { issues: read.flatMap((list) => (Array.isArray(list) ? list : [null])) } : null;
    const since = new Date(Date.now() - REFUSED_MEMORY_MS).toISOString();
    const existing = [...apiAll(`${repo}/issues?state=open`), ...apiAll(`${repo}/issues?state=closed&since=${since}`)]
      .filter((i) => !i.pull_request && isTrusted(i));
    const plan = planIssues({ findings, proposals, existing, reportName, taken: await takenBy(proposals?.issues ?? []), theme: process.env.THEME ?? '' });

    const report = [`### Publication des propositions${dryRun ? ' (dry-run : rien n\'est écrit)' : ''}`, ''];
    let failed = false;
    for (const issue of plan.create) {
      const args = ['issue', 'create', '--title', issue.title, ...issue.labels.flatMap((l) => ['--label', l])];
      if (dryRun) {
        console.log(`[dry-run] gh ${args.join(' ')}\n${issue.body}\n${issue.dev ? '[dry-run] gh workflow run ai-dev.yml -f issue=<numéro>\n' : ''}`);
        report.push(`- créerait [${issue.labels.join(', ')}] ${issue.title}`);
        continue;
      }
      try {
        const bodyFile = join(mkdtempSync(join(tmpdir(), 'triage-')), 'body.md');
        writeFileSync(bodyFile, issue.body);
        const url = execFileSync('gh', [...args, '--body-file', bodyFile], { encoding: 'utf8' }).trim();
        const number = /\/issues\/(\d+)\s*$/.exec(url)?.[1];
        report.push(`- créée ${url} [${issue.labels.join(', ')}]`);
        // Un label posé par GITHUB_TOKEN ne déclenche aucun workflow : le développement est lancé ici.
        if (issue.dev && number) {
          try {
            execFileSync('gh', ['workflow', 'run', 'ai-dev.yml', '-f', `issue=${number}`], { stdio: 'inherit' });
          } catch {
            failed = true;
            report.push(`  - lancement d'ai-dev refusé pour #${number} : le watchdog le relancera`);
          }
        }
      } catch (e) {
        failed = true;
        report.push(`- ÉCHEC de la création de « ${issue.title} » : ${String(e?.message ?? e).split('\n')[0]}`);
      }
    }
    if (plan.create.length === 0) report.push('- aucune issue à créer');
    if (plan.rejected.length) report.push('', 'Écartées :', ...plan.rejected.map((r) => `- « ${r.title} » — ${r.reason}`));
    console.log(report.join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `${report.join('\n')}\n`, { flag: 'a' });
    if (failed) process.exit(1);
  } else {
    console.error('usage : triage-publish.mjs skip-model <summary.json> <forcé> <récentes> | findings <summary.json> <rapport> | check-research-output <sortie.json> | publish <summary.json> <rapport> <sortie.json>…');
    process.exit(2);
  }
}
