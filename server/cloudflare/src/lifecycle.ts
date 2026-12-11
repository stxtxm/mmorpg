// Politique de cycle de vie du Durable Object, pure et testable.
//
// Objectif : ne JAMAIS laisser tourner l'alarme 24/7. Le plan gratuit Cloudflare
// autorise 100 000 requêtes DO et 100 000 écritures par jour ; une alarme à 2 Hz
// consomme à elle seule 172 800 requêtes + 172 800 `setAlarm` par jour.
//
// - un humain est connecté  -> tick de jeu 20 Hz (contrat de sync) ;
// - fenêtre de simulation  -> tick réduit 2 Hz (bots/mobs, aucun client à servir) ;
// - sinon                   -> aucune alarme, le DO hiberne.

export const HUMAN_TICK_HZ = 20;
export const BOTS_TICK_HZ = 2;
/** Durée d'une fenêtre de simulation déclenchée par le cron (3 min / heure). */
export const BOTS_SIM_MS = 3 * 60 * 1000;

export interface AlarmState {
  humanSockets: number;
  botsUntil: number;
  now: number;
}

/** Délai avant la prochaine alarme, ou `null` s'il faut arrêter la boucle. */
export function nextAlarmDelayMs({ humanSockets, botsUntil, now }: AlarmState): number | null {
  if (humanSockets > 0) return 1000 / HUMAN_TICK_HZ;
  if (now < botsUntil) return 1000 / BOTS_TICK_HZ;
  return null;
}

/** Vrai si le monde avance (humain connecté ou fenêtre de simulation ouverte). */
export function isWorldLive({ humanSockets, botsUntil, now }: AlarmState): boolean {
  return humanSockets > 0 || now < botsUntil;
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
