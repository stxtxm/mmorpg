#!/usr/bin/env node
// Texte de confiance pour les prompts des agents AI, et porte d'entrée d'ai-dev.
// Le dépôt est public : n'importe quel compte GitHub peut ouvrir ou commenter une issue.
// Seuls le propriétaire, les collaborateurs et le bot du pipeline parlent aux agents.
// Les objets manipulés sont ceux de l'API REST de GitHub (issue, commentaire, review).
import { execFileSync } from 'node:child_process';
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

/** Ligne du bundle de triage : le titre d'une issue externe est masqué (il sert au dédoublonnage, pas de consigne). */
export function issueLine(issue) {
  return `- #${issue.number} [${labelNames(issue).join(',')}]: ${isTrusted(issue) ? issue.title : '(externe)'}`;
}

/** ai-dev ne développe que les issues du propriétaire, d'un collaborateur ou du bot (un collaborateur recopie celle qu'il veut). */
export function devGate(issue) {
  if (!isTrusted(issue)) return { ok: false, reason: `issue ouverte par un compte externe (${issue?.user?.login ?? '?'})` };
  return { ok: true, reason: '' };
}

// shortcut: une seule page de 100 éléments par appel (les 100 plus anciens commentaires) ; paginer si un fil dépasse 100.
function api(path) {
  return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, n = ''] = process.argv.slice(2);
  const repo = `repos/${process.env.GITHUB_REPOSITORY}`;
  if (cmd === 'open-issues') {
    const open = api(`${repo}/issues?state=open&per_page=100`).filter((i) => !i.pull_request);
    console.log(open.map(issueLine).join('\n'));
  } else if (!/^\d+$/.test(n)) {
    console.error('usage : trust.mjs issue|pr-feedback|dev-gate <numéro> · trust.mjs open-issues');
    process.exit(2);
  } else if (cmd === 'issue') {
    console.log(issueContext(api(`${repo}/issues/${n}`), api(`${repo}/issues/${n}/comments?per_page=100`)));
  } else if (cmd === 'pr-feedback') {
    console.log(prFeedback(api(`${repo}/pulls/${n}/reviews?per_page=100`), api(`${repo}/issues/${n}/comments?per_page=100`)));
  } else if (cmd === 'dev-gate') {
    const gate = devGate(api(`${repo}/issues/${n}`));
    if (!gate.ok) { console.log(gate.reason); process.exit(3); }
  } else {
    console.error(`commande inconnue : ${cmd}`);
    process.exit(2);
  }
}
