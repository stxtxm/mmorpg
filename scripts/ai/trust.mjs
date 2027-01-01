#!/usr/bin/env node
// Texte de confiance pour les prompts des agents AI, et porte d'entrée d'ai-dev.
// Le dépôt est public : n'importe quel compte GitHub peut ouvrir ou commenter une issue.
// Seuls le propriétaire, les collaborateurs et le bot du pipeline parlent aux agents.
// Les objets manipulés sont ceux de l'API REST de GitHub (issue, commentaire, review).
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const BOT_LOGIN = 'github-actions[bot]';
// `CONTRIBUTOR` (un commit déjà mergé) n'en fait pas partie : c'est un compte externe.
const TRUSTED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

export function isTrusted(item) {
  return TRUSTED_ASSOCIATIONS.has(item?.author_association) || item?.user?.login === BOT_LOGIN;
}

const labelNames = (issue) => (issue.labels ?? []).map((l) => l.name);

/** Énoncé d'une issue pour un agent : rien d'un auteur externe, et seulement les commentaires de confiance. */
export function issueContext(issue, comments = []) {
  if (!isTrusted(issue)) return `Issue #${issue.number} : ouverte par un compte externe, son texte n'est pas transmis à l'agent.`;
  return [
    `# ${issue.title} (#${issue.number})`,
    `Labels : ${labelNames(issue).join(', ') || 'aucun'}`,
    '',
    issue.body ?? '',
    ...comments.filter(isTrusted).map((c) => `\n## Commentaire de ${c.user.login} (${c.created_at})\n${c.body ?? ''}`),
  ].join('\n');
}

/** Retours de review d'une PR pour l'agent dev : reviews et commentaires d'auteurs de confiance uniquement. */
export function prFeedback(reviews = [], comments = []) {
  return [
    '## Reviews formelles',
    ...reviews.filter(isTrusted).map((r) => `- [${r.state}] ${r.user.login} (${r.submitted_at}) : ${r.body ?? ''}`),
    '',
    '## Commentaires (les retours bloquants sont en bas)',
    ...comments.filter(isTrusted).map((c) => `### ${c.user.login} (${c.created_at})\n${c.body ?? ''}\n`),
  ].join('\n');
}

/** Plan (cases à cocher) laissé par la dernière passe d'ai-dev, si elle s'est arrêtée avant la fin. */
export function lastPlan(comments = []) {
  const last = comments.filter((c) => isTrusted(c) && c.body?.includes('<!-- ai-unfinished -->')).at(-1);
  return (last?.body.match(/^ *- \[[ xX]\] .+$/gm) ?? []).join('\n');
}

/** Ligne du bundle de triage : le titre d'une issue externe est masqué (il sert au dédoublonnage, pas de consigne). */
export function issueLine(issue) {
  return `- #${issue.number} [${labelNames(issue).join(',')}]: ${isTrusted(issue) ? issue.title : '(externe)'}`;
}

/**
 * Porte d'entrée d'ai-dev. Il ne développe que les issues du propriétaire, d'un collaborateur ou du bot,
 * et une issue majeure (`ai:amelioration`) seulement sur le feu vert d'un humain : un `ai:dev` posé par
 * un humain et pas retiré par un humain depuis. Les poses et retraits du bot (blocage, relance du
 * watchdog) ne comptent pas. `events` = événements de l'issue, du plus ancien au plus récent.
 */
export function devGate(issue, events = []) {
  if (!isTrusted(issue)) {
    return { ok: false, reason: `issue ouverte par un compte externe (${issue?.user?.login ?? '?'}) ; un collaborateur peut recopier la demande dans une nouvelle issue` };
  }
  if (labelNames(issue).includes('ai:amelioration')) {
    let approved = false;
    for (const e of events) {
      // Humain = acteur connu qui n'est pas une application (`github-actions[bot]` ou toute autre).
      if (e.label?.name !== 'ai:dev' || !e.actor?.login || e.actor.login.endsWith('[bot]')) continue;
      if (e.event === 'labeled') approved = true;
      if (e.event === 'unlabeled') approved = false;
    }
    if (!approved) return { ok: false, reason: 'issue majeure (`ai:amelioration`) : elle n\'est développée qu\'après un label `ai:dev` posé par un humain' };
  }
  return { ok: true, reason: '' };
}

/**
 * Sens inverse : texte venu d'un modèle ou d'un rapport (un détail d'anomalie peut citer un nom de joueur),
 * avant publication sur GitHub. Ni commentaire HTML (marqueurs du pipeline, empreinte forgée), ni mention
 * qui notifierait un compte.
 */
export const cleanText = (text) => String(text).replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').replace(/@(?=[A-Za-z0-9])/g, '@\u200b');

/**
 * Résumé écrit par l'agent dev, avant d'en faire le corps ou un commentaire d'une PR : borné, et sans
 * référence `#N` active (un « Closes #12 » du modèle fermerait l'issue 12 au merge).
 * shortcut: un mot-clé de fermeture suivi de l'URL complète d'une issue passe encore ; à neutraliser si un merge ferme une issue imprévue.
 */
export const cleanSummary = (text) => cleanText(text).replace(/#(?=\d)/g, '#\u200b').trim().slice(0, 3000);

export function api(path) {
  return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
}

/** Toutes les pages d'une liste de l'API (100 éléments par page, 20 pages au plus). */
export function apiAll(path) {
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const batch = api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, n = ''] = process.argv.slice(2);
  const repo = `repos/${process.env.GITHUB_REPOSITORY}`;
  if (cmd === 'clean') {
    // Fichier absent ou démesuré : pas de résumé.
    let text = '';
    try { if (statSync(n).size <= 64 * 1024) text = readFileSync(n, 'utf8'); } catch { /* absent */ }
    process.stdout.write(cleanSummary(text));
  } else if (cmd === 'open-issues') {
    const open = apiAll(`${repo}/issues?state=open`).filter((i) => !i.pull_request);
    console.log(open.map(issueLine).join('\n'));
  } else if (!/^\d+$/.test(n)) {
    console.error('usage : trust.mjs issue|pr-feedback|plan|dev-gate <numéro> · trust.mjs open-issues · trust.mjs clean <fichier>');
    process.exit(2);
  } else if (cmd === 'issue') {
    console.log(issueContext(api(`${repo}/issues/${n}`), apiAll(`${repo}/issues/${n}/comments`)));
  } else if (cmd === 'pr-feedback') {
    console.log(prFeedback(apiAll(`${repo}/pulls/${n}/reviews`), apiAll(`${repo}/issues/${n}/comments`)));
  } else if (cmd === 'plan') {
    process.stdout.write(lastPlan(apiAll(`${repo}/issues/${n}/comments`)));
  } else if (cmd === 'dev-gate') {
    const gate = devGate(api(`${repo}/issues/${n}`), apiAll(`${repo}/issues/${n}/events`));
    if (!gate.ok) { console.log(gate.reason); process.exit(3); }
  } else {
    console.error(`commande inconnue : ${cmd}`);
    process.exit(2);
  }
}
