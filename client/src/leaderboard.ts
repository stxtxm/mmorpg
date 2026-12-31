// Tableau d'honneur : rendu HTML sûr (données serveur échappées) et lisible, sans dépendance DOM.
// Classement consultatif des aventuriers connectés ; le serveur décide du tri et du bornage.

import type { LeaderboardEntry } from './protocol';

export interface LeaderboardView {
  entries: LeaderboardEntry[];
  online: number;
}

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));

/** Contenu du panneau « Tableau d'honneur » (nom, niveau, quêtes rendues, marque « vous »). */
export function leaderboardHtml(board: LeaderboardView | null): string {
  if (!board) {
    return `<div id="menu-honor" role="region" aria-label="Tableau d'honneur, classement en cours de chargement">
      <p class="note">Chargement du tableau d'honneur…</p>
    </div>`;
  }
  const online = Math.max(0, Math.floor(board.online));
  const label = `Tableau d'honneur, ${online} aventurier${online > 1 ? 's' : ''} en ligne`;
  const rows = board.entries.map((e, i) => {
    const quests = Math.max(0, Math.floor(e.quests));
    const questLabel = `${quests} quête${quests > 1 ? 's' : ''} rendue${quests > 1 ? 's' : ''}`;
    return `<li class="board-row${e.me ? ' me' : ''}"${e.me ? ' aria-current="true"' : ''}>
      <span class="board-rank" aria-hidden="true">${i + 1}</span>
      <span class="board-who"><b>${esc(e.name)}</b>${e.me ? ' <span class="board-you">vous</span>' : ''}<small>Niveau ${e.level} · ${questLabel}</small></span>
      <span class="board-xp">${e.xp} XP</span>
    </li>`;
  }).join('');
  const more = online > board.entries.length
    ? ` ${online} en ligne, ${board.entries.length} affichés (top ${board.entries.length}).`
    : '';
  return `<div id="menu-honor" role="region" aria-label="${label}">
    <p class="note">Aventuriers connectés, triés par niveau puis XP. Classement consultatif : ni bonus ni pénalité.${more}</p>
    ${rows ? `<ol class="board">${rows}</ol>` : '<p class="note">Aucun aventurier en ligne.</p>'}
  </div>`;
}
