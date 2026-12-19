#!/usr/bin/env node
// Publication du triage (docs/AI_PIPELINE.md) : le modèle propose, le code décide.
// - `computeFindings` : constats tirés du rapport par calcul, sans modèle (session plantée,
//   anomalies critiques nouvelles, indicateurs de la simulation hors fourchette). Le triage
//   produit donc des issues même quand tous les modèles sont à sec.
// - `planIssues` : fonction pure qui valide, dédoublonne, plafonne et classe. Elle reçoit les
//   constats calculés (dont ceux de la simulation : classe `equilibrage`, jamais proposée par
//   le modèle) et les propositions du modèle, lues comme des données.
// - CLI : seul endroit qui écrit sur GitHub, par `gh` et des tableaux d'arguments (aucun shell).
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { apiAll, cleanText, isTrusted } from './trust.mjs';

export const CAPS = { bug: 4, equilibrage: 2, contenu: 1, innovation: 1 }; // par exécution
export const INNOVATION_COOLDOWN_MS = 12 * 3_600_000;
export const REFUSED_MEMORY_MS = 30 * 24 * 3_600_000;
// Une issue porte `ai:candidate` et exactement un label de classe ; `ai:dev` pour les classes mineures.
export const CLASS_LABEL = { bug: 'bug', equilibrage: 'equilibrage', contenu: 'contenu', innovation: 'ai:amelioration' };
const SOURCE_HOSTS = new Set(['oldschool.runescape.wiki', 'en.wikipedia.org', 'bg3.wiki']);
// Décisions du propriétaire, à ne plus reproposer : aujourd'hui le boss mondial, désactivé volontairement.
const REFUSED_TITLES = [/\bboss\b/i, /\btitan\b/i];
// Panne d'hébergement (endpoint injoignable, quota) : aucun correctif de code à demander à un agent.
const HOSTING_TYPES = new Set(['endpoint_unreachable']);
const MAX_OUTPUT_BYTES = 256 * 1024;

/** @typedef {{ kind: string, title: string, body: string, fingerprint?: string, files?: string[], sources?: string[] }} Item */
/** @typedef {{ number: number, title: string, body?: string | null, state: string, state_reason?: string | null, labels?: { name: string }[], created_at: string, closed_at?: string | null }} Existing */

const normFp = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N} _.:#@/()=,+-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
/** Empreinte portée par le corps d'une issue (`<!-- fp:… -->`), ou chaîne vide. */
export const fingerprintOf = (body) => normFp(/<!--\s*fp:(.*?)\s*-->/.exec(String(body ?? ''))?.[1]);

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

/** Valide une proposition du modèle. Renvoie l'item nettoyé, ou le motif du rejet. */
function validateProposal(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'proposition illisible';
  if (!['bug', 'contenu', 'innovation'].includes(p.kind)) return `classe inconnue ou réservée au calcul : ${String(p.kind).slice(0, 30)}`;
  if (typeof p.title !== 'string' || typeof p.body !== 'string') return 'titre ou corps manquant';
  const title = cleanText(p.title).replace(/\s+/g, ' ').trim();
  if (title.length < 8 || title.length > 90) return `titre de ${title.length} caractères (8 à 90 attendus)`;
  if (p.body.length > 6000) return `corps de ${p.body.length} caractères (6 000 au plus)`;
  const body = cleanText(p.body).trim();
  if (!/crit[èe]res d['’]acceptation/i.test(body)) return "section « Critères d'acceptation » absente";
  if (REFUSED_TITLES.some((re) => re.test(title))) return 'sujet écarté par une décision du propriétaire';
  // Un constat de la simulation est complet : repris sous une autre classe, il échapperait à la simulation A/B de la revue.
  if (normFp(p.fingerprint).startsWith('equilibrage:')) return 'empreinte réservée aux constats de la simulation';
  const strings = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : []);
  const files = strings(p.files).filter((f) => /^[\w./-]{1,120}$/.test(f)).slice(0, 12);
  const sources = strings(p.sources).filter((s) => {
    try { const u = new URL(s); return u.protocol === 'https:' && SOURCE_HOSTS.has(u.hostname); } catch { return false; }
  }).slice(0, 5);
  let kind = p.kind;
  // Mineur ou majeur : l'annonce du modèle n'est qu'une proposition. Un contenu qui touche le protocole
  // ou annonce plus de 3 fichiers de code est une innovation (décision humaine, sources exigées).
  const code = files.filter((f) => /^(client|server)\//.test(f));
  if (kind === 'contenu' && (code.length > 3 || code.some((f) => f.endsWith('protocol.ts')))) kind = 'innovation';
  if (kind === 'innovation' && sources.length === 0) {
    return `${p.kind === 'contenu' ? 'contenu reclassé en innovation (protocole ou plus de 3 fichiers de code) ; ' : ''}innovation sans source sur un hôte autorisé (${[...SOURCE_HOSTS].join(', ')})`;
  }
  return { kind, title, body, fingerprint: typeof p.fingerprint === 'string' ? p.fingerprint : '', files, sources };
}

/**
 * Décide des issues à créer. Fonction pure.
 * @param {{ findings?: Item[], proposals?: unknown, existing?: Existing[], reportName?: string, nowMs?: number }} input
 *   `proposals` = contenu de `triage-output.json` (`{ issues: [...] }`), non fiable ; `existing` = issues du dépôt
 *   (ouvertes, et fermées récemment), d'auteurs de confiance.
 * @returns {{ create: { kind: string, title: string, body: string, labels: string[], dev: boolean, fingerprint: string, computed: boolean }[], rejected: { title: string, reason: string }[] }}
 */
export function planIssues({ findings = [], proposals = null, existing = [], reportName = '', nowMs = Date.now() }) {
  /** @type {ReturnType<typeof planIssues>['create']} */
  const create = [];
  /** @type {{ title: string, reason: string }[]} */
  const rejected = [];
  const count = { bug: 0, equilibrage: 0, contenu: 0, innovation: 0 };
  const labels = (i) => (i.labels ?? []).map((l) => l.name);
  const open = existing.filter((i) => i.state === 'open');
  const refused = existing.filter((i) => i.state === 'closed' && i.state_reason === 'not_planned' && nowMs - Date.parse(i.closed_at ?? '') < REFUSED_MEMORY_MS);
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
        '',
        item.body,
        ...(item.sources?.length ? ['', '## Sources', ...item.sources.map((s) => `- ${s}`)] : []),
        '',
        '---',
        `${computed ? 'Constat calculé' : 'Proposition du modèle de triage'}${reportName ? ` · rapport \`${reportName}\`` : ''} · classe \`${item.kind}\``,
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
        const valid = validateProposal(p);
        if (typeof valid === 'string') rejected.push({ title: cleanText(String(p?.title ?? '(sans titre)')).slice(0, 90), reason: valid });
        else consider(valid, false);
      }
    }
  }
  return { create, rejected };
}

// --- CLI ---
// triage-publish.mjs skip-model <summary.json> <forcé : true|false> <innovations de moins de 12 h>  → true | false
// triage-publish.mjs findings <summary.json> <rapport>                         → constats calculés, en Markdown (pour le bundle)
// triage-publish.mjs publish <summary.json> <rapport> <triage-output.json>     → crée les issues (DRY_RUN=true : affiche seulement)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, summaryPath = '', reportName = '', outputPath = ''] = process.argv.slice(2);
  const readJson = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
  if (cmd === 'check-research-output') {
    // Pas d'appel à GitHub : dédoublonnage et publication restent dans le job publish.
    const file = lstatSync(summaryPath, { throwIfNoEntry: false });
    const proposals = file?.isFile() && file.size <= MAX_OUTPUT_BYTES ? readJson(summaryPath) : null;
    const list = proposals?.issues;
    if (!Array.isArray(list) || (list.length > 0 && !planIssues({ proposals }).create.length)) process.exitCode = 1;
    process.exit();
  }

  const findings = computeFindings(readJson(summaryPath), reportName);
  if (cmd === 'skip-model') {
    console.log(String(skipModel(readJson(summaryPath), { force: reportName === 'true', recentInnovations: Number(outputPath) || 0 })));
  } else if (cmd === 'findings') {
    console.log(findings.length ? findings.map((f) => `- [${f.kind}] fingerprint \`${f.fingerprint}\` — ${f.title}`).join('\n') : '- aucun');
  } else if (cmd === 'publish') {
    const dryRun = process.env.DRY_RUN === 'true';
    const repo = `repos/${process.env.GITHUB_REPOSITORY}`;
    // Sortie du modèle : un fichier de données, borné en taille ; absent = modèle indisponible ou court-circuité.
    let proposals = null;
    if (outputPath && existsSync(outputPath)) {
      proposals = statSync(outputPath).size <= MAX_OUTPUT_BYTES ? readJson(outputPath) ?? {} : {};
    }
    const since = new Date(Date.now() - REFUSED_MEMORY_MS).toISOString();
    const existing = [...apiAll(`${repo}/issues?state=open`), ...apiAll(`${repo}/issues?state=closed&since=${since}`)]
      .filter((i) => !i.pull_request && isTrusted(i));
    const plan = planIssues({ findings, proposals, existing, reportName });

    const report = [`### Publication du triage${dryRun ? ' (dry-run : rien n\'est écrit)' : ''}`, ''];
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
    console.error('usage : triage-publish.mjs skip-model <summary.json> <forcé> <récentes> | findings <summary.json> <rapport> | publish <summary.json> <rapport> <triage-output.json>');
    process.exit(2);
  }
}
