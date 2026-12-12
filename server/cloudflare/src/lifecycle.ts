// Politique de cycle de vie du Durable Object, pure et testable.
//
// Le plan gratuit Cloudflare autorise 100 000 requêtes DO et 100 000 lignes
// écrites par jour (une alarme = 1 requête ; un `setAlarm` ou une clé `put` =
// 1 écriture). Le budget des alarmes doit donc rester très en dessous, humain
// connecté ou non :
//
// - un humain est connecté  -> tick de jeu 20 Hz (contrat de sync) par une
//   boucle `setInterval` EN MÉMOIRE : ni alarme ni écriture par tick. Une
//   alarme « chien de garde » toutes les 30 s relance la boucle si le DO a été
//   recréé et cadence les sauvegardes : 120 alarmes + 120 `setAlarm` par heure,
//   au lieu de 72 000 + 72 000 avec l'ancienne chaîne d'alarmes à 20 Hz ;
// - aucun humain            -> tick des bots à 0,5 Hz par alarme, **en continu** :
//   86 400 / 2 = 43 200 alarmes + `setAlarm` par jour, soit ~43 % de chaque
//   quota gratuit. Les bots habitants jouent donc 24/7 (pas de 2 s découpé en
//   sous-pas par le moteur, cf. engine.ts), avec plus de la moitié du quota
//   réservée aux joueurs réels.
//
// Ne jamais remonter la cadence bots-only au-delà de ~1 Hz en continu
// (86 400/jour laisserait trop peu de marge), et surtout pas 2 Hz
// (172 800/jour : dépassement du quota gratuit garanti).

export const HUMAN_TICK_HZ = 20;
/** Bots sans humain : 1 alarme toutes les 2 s, en continu (voir budget ci-dessus). */
export const BOTS_TICK_HZ = 0.5;
/** Avec un humain : période de l'alarme « chien de garde » (la boucle 20 Hz tourne en mémoire). */
export const WATCHDOG_MS = 30_000;
/** Sauvegardes (monde + profils modifiés) : au plus une salve par minute. */
export const SAVE_EVERY_MS = 60_000;
/** Plafond de connexions simultanées (au-delà : fermeture 1013), comme le serveur Node. */
export const MAX_PLAYERS = 1000;
/** Délai accordé à une socket pour envoyer `hello`, comme le serveur Node. */
export const HELLO_TIMEOUT_MS = 10_000;
/**
 * Ancienne fenêtre de simulation du cron horaire (conservée pour compatibilité
 * du endpoint `/bots/simulate`, encore appelé par le handler `scheduled`) :
 * le mode continu ne dépend plus de `botsUntil`, ce paramètre n'a plus qu'un
 * effet vestigial (échéance affichée dans le rapport).
 */
export const BOTS_SIM_MS = 3 * 60 * 1000;

export interface AlarmState {
  humanSockets: number;
  botsUntil: number;
  now: number;
}

/** Délai avant la prochaine alarme. Toujours non-null : la chaîne d'alarmes ne s'arrête jamais. */
export function nextAlarmDelayMs({ humanSockets }: AlarmState): number {
  if (humanSockets > 0) return WATCHDOG_MS;
  return 1000 / BOTS_TICK_HZ;
}

/** Vrai si le monde avance : toujours vrai (20 Hz avec humain, 0,5 Hz sinon). */
export function isWorldLive(_state: AlarmState): boolean {
  return true;
}

/** Vrai si une socket acceptée à `since` a laissé passer le délai de `hello`. */
export function helloExpired(since: number, now: number): boolean {
  return now - since >= HELLO_TIMEOUT_MS;
}

/**
 * Monde persisté avant le moteur partagé (clés `bots` et `startedAt`) converti en sauvegarde
 * du moteur : les bots habitants gardent leur progression au premier déploiement. Le moteur
 * revalide tout (un bot illisible repart neuf). `undefined` s'il n'y a rien à reprendre.
 */
export function legacyWorldSave(bots: unknown, startedAt: unknown, now: number): unknown {
  if (!Array.isArray(bots)) return undefined;
  return {
    v: 1, startedAt, nextId: 1, tick: 0, anomalies: [],
    bots: bots.filter((b) => b && typeof b === 'object').map((b: { id?: unknown; brain?: { memory?: unknown; stats?: unknown } }) => ({
      id: b.id, profile: { ...b, v: 1, at: now }, memory: b.brain?.memory, stats: b.brain?.stats,
    })),
  };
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
