// Politique de cycle de vie du Durable Object, pure et testable.
//
// Le plan gratuit Cloudflare autorise 100 000 requêtes DO et 100 000 écritures
// par jour. Le budget des alarmes doit donc rester très en dessous, humain
// connecté ou non :
//
// - un humain est connecté  -> tick de jeu 20 Hz (contrat de sync) — le temps
//   de sa présence uniquement, pas un coût fixe quotidien ;
// - aucun humain            -> tick des bots à 0,5 Hz, **en continu** :
//   86 400 / 2 = 43 200 alarmes + `setAlarm` par jour, soit ~43 % de chaque
//   quota gratuit. Les bots habitants jouent donc 24/7 (décision toutes les
//   2 s, dt=2 par tick — le coût CPU d'un tick ne dépend pas de dt), avec plus
//   de la moitié du quota réservée aux joueurs réels.
//
// L'ancien régime (fenêtre cron de 3 min/h à 2 Hz, DO en pause le reste du
// temps) est abandonné : les bots ne jouaient presque jamais et la plupart des
// rapports de collecte tombaient sur un monde `paused` sans progression. En
// revanche, ne jamais remonter la cadence bots-only au-delà de ~1 Hz en
// continu (86 400/jour laisserait trop peu de marge), et surtout pas 2 Hz
// (172 800/jour : dépassement du quota gratuit garanti).

export const HUMAN_TICK_HZ = 20;
/** Bots sans humain : 1 alarme toutes les 2 s, en continu (voir budget ci-dessus). */
export const BOTS_TICK_HZ = 0.5;
/**
 * Ancienne fenêtre de simulation du cron horaire (conservée pour compatibilité
 * du endpoint `/bots/simulate`, encore appelé par le handler `scheduled`) :
 * le mode continu ne dépend plus de `botsUntil`, ce paramètre n'a plus qu'un
 * effet vestigial (réveil immédiat/stockage de l'échéance).
 */
export const BOTS_SIM_MS = 3 * 60 * 1000;

export interface AlarmState {
  humanSockets: number;
  botsUntil: number;
  now: number;
}

/**
 * Nombre de sous-pas pour le MOUVEMENT dans un tick bots-only (dt=2 s).
 * À dt=2, un pas unique fait sauter le joueur/bot de 12 unités : la destination
 * tombe au cœur des zones verrouillées, les deux axes sont bloqués et la
 * découverte de zones ne se déclenche jamais — les bots restent figés à la
 * frontière pendant que les mobs les tapent (constaté en télémétrie le
 * 2026-12-12 après le passage en continu). Découper en pas de 0,05 s (comme
 * le tick humain) avec découverte entre sous-pas restaure le comportement
 * normal, pour un coût CPU négligeable (applyMove est quasi gratuit).
 * L'IA/combat restent à un pas par alarme : cadence de décision inchangée.
 */
export function movementSubSteps(dt: number): number {
  if (!Number.isFinite(dt) || dt <= 0) return 1;
  return Math.min(40, Math.max(1, Math.ceil(dt / 0.05)));
}

/**
 * Cadence de DÉCISION des bots à l'intérieur d'une alarme bots-only : toutes
 * les 0,5 s de simulation. À une décision par alarme de 2 s, un bot traverse
 * sa cible entre deux décisions (pas de 12 u pour une portée d'attaque de
 * 2,5 u) et ne la frappe jamais — constaté en télémétrie le 2026-12-12 :
 * bots en mouvement mais 0 kill/0 dégât émis en régime continu. Toutes les
 * 0,5 s (pas de 3 u), au moins un point de décision tombe dans le disque
 * d'attaque (diamètre 5 u mob / 6,4 u boss) lors d'une traversée. En mode
 * humain (dt=0,05, 1 sous-pas) la décision reste à chaque tick, inchangée.
 */
export function botDecisionEverySubSteps(subDt: number): number {
  if (!Number.isFinite(subDt) || subDt <= 0) return 1;
  return Math.max(1, Math.round(0.5 / subDt));
}

/**
 * Anti-blocage des bots : au-delà de cette durée de simulation à vouloir
 * bouger sans aucun déplacement réel (frontière de zone verrouillée, cible
 * inatteignable derrière un polygone…), le bot est téléporté au village et
 * repart de là — sa progression de découverte redevient effective au lieu de
 * presser indéfiniment la frontière. Les humains ne sont jamais téléportés.
 */
export const STUCK_TELEPORT_MS = 15_000;

/** Compteur de blocage : accumule `dtMs` si mouvement intenté sans déplacement, sinon 0. */
export function nextStuckMs(prevMs: number, intended: boolean, moved: boolean, dtMs: number): number {
  if (!intended || moved) return 0;
  const prev = Number.isFinite(prevMs) && prevMs > 0 ? prevMs : 0;
  return prev + Math.max(0, dtMs);
}

/** Délai avant la prochaine alarme. Toujours non-null : la boucle ne s'arrête jamais. */
export function nextAlarmDelayMs({ humanSockets }: AlarmState): number {
  if (humanSockets > 0) return 1000 / HUMAN_TICK_HZ;
  return 1000 / BOTS_TICK_HZ;
}

/** Vrai si le monde avance : toujours vrai (20 Hz avec humain, 0,5 Hz sinon). */
export function isWorldLive(_state: AlarmState): boolean {
  return true;
}

/** Heure UTC du passage du cron qui relance le pipeline GitHub (une fois par jour). */
export const DAILY_PING_HOUR_UTC = 5;

/**
 * Vrai si ce passage du cron doit relancer le pipeline GitHub. GitHub abandonne souvent
 * ses propres runs planifiés sous charge ; ce rappel garantit une session de triage par jour.
 */
export function isDailyPingTime(scheduledTime: number): boolean {
  return new Date(scheduledTime).getUTCHours() === DAILY_PING_HOUR_UTC;
}
