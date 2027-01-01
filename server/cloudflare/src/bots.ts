// Bots « habitants » du monde : IA pure et testable, jouée PAR LE SERVEUR. Ils apparaissent comme
// des joueurs normaux : ils chassent, font les quêtes, vendent leur butin, améliorent leur
// équipement, se reposent, et publient la télémétrie d'équilibrage (`buildBalance`). Leur
// politique est le BOT DE RÉFÉRENCE de l'équilibrage (docs/GAMEPLAY.md) : elle est figée.
// IMPORTANT : server/cloudflare/src/bots.ts doit rester IDENTIQUE (test de parité).

import { GEAR_NPC, POTIONS, SELL, ZONES, nextGear, questById, type Gear, type GearSlot } from './gameplay.js';
import { MAX_LEVEL, xpFactor } from './combat.js';
import { MOB_TYPES, mobType } from './mobs.js';
import { EXPLORE_CELL, isExplored, makeExploreGrid, type ExploreGrid } from './zones.js';
import { POIS } from './geography.js';
import { WORLD_RADIUS } from './movement.js';

export const BOT_NAMES = ['Aria', 'Borin', 'Selene', 'Kael', 'Nyx', 'Orin', 'Talia', 'Darok'];

export function botName(index: number): string {
  return `Bot-${BOT_NAMES[Math.abs(Math.floor(index)) % BOT_NAMES.length]}`;
}

export interface BotQuestView {
  id: string;
  giver: string;
  turnIn: string;
  title: string;
  accepted: boolean;
  completed: boolean;
  ready: boolean;
  available: boolean;
  /** Quête en cours : avancement des objectifs, dans l'ordre de la définition. */
  progress?: number[];
}

export interface BotMobView {
  id: string; x: number; z: number; hp: number; state: string;
  type: string; level: number;
  /** Joueur que le monstre poursuit (id), ou null. */
  targetId: string | null;
}

export interface BotBossView {
  id: string;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  state: string;
  windupIn?: number;
}

export interface BotShopView {
  npc: string;
  items: Array<{ item: string; price: number }>;
}

export interface BotWorldView {
  self: {
    id: string; x: number; z: number; hp: number; maxHp: number; level: number; dead: boolean;
    /** Paliers d'équipement (absent = aucun) et fin du délai des potions (ms, absent = prête). */
    gear?: Gear; potionReadyAt?: number;
  };
  /** Monstres vivants et atteignables. */
  mobs: BotMobView[];
  npcs: Array<{ id: string; x: number; z: number }>;
  quests: BotQuestView[];
  items: Record<string, number>;
  safeRadius: number;
  boss?: BotBossView | null;
  gold?: number;
  shops?: BotShopView[];
  /** Zones déverrouillées et bitset d'exploration (cf. zones.ts) : pour ouvrir la zone suivante. */
  unlocked?: readonly string[];
  explored?: Uint8Array;
}

export type BotAbility = 'basic' | 'skill' | 'dodge';

export interface BotAction {
  move: { dx: number; dz: number };
  attack?: BotAbility;
  /** Monstre visé par `attack` (id). */
  target?: string;
  /** PNJ à qui parler (ouvre le dialogue côté serveur : stats/report). */
  talk?: string;
  accept?: string;
  turnIn?: string;
  buy?: { item: string; npc: string };
  /** Revente du surplus à ce marchand. */
  sell?: { npc: string; items: Array<{ item: string; count: number }> };
  /** Emplacements à améliorer chez la forgeronne. */
  upgrade?: GearSlot[];
  /** Potion à boire (id d'objet). */
  usePotion?: string;
  /** Contenu épuisé : le bot repart du niveau 1 (le moteur remet son personnage à zéro). */
  rebirth?: true;
  /** Activité du moment, pour la télémétrie de rythme. */
  doing?: 'fight' | 'rest';
  /** Message de chat occasionnel (déjà filtré par le serveur). */
  chat?: string;
}

export interface BotMemory {
  targetId: string | null;
  npcGoal: string | null;
  nextAttackAt: number;
  nextSkillAt: number;
  nextDodgeAt?: number;
  /** Au repos jusqu'à REST_UNTIL ; course en cours ; élites à ne pas retenter avant cette heure (ms). */
  resting?: boolean;
  errand?: 'gear' | 'potions' | 'sell' | null;
  eliteBan?: Record<string, number>;
  /** Route barrée (posé par le moteur) : il repasse par le village avant de reprendre sa ligne droite. */
  detour?: boolean;
  nextDecisionAt: number;
  nextChatAt: number;
  lastX: number;
  lastZ: number;
  distance: number;
}

export function createBotMemory(): BotMemory {
  return {
    targetId: null, npcGoal: null, nextAttackAt: 0, nextSkillAt: 0, nextDodgeAt: 0,
    resting: false, errand: null, eliteBan: {},
    nextDecisionAt: 0, nextChatAt: 0, lastX: NaN, lastZ: NaN, distance: 0,
  };
}

const ATTACK_RANGE = 2.5; // < portée serveur (2.8 + rayon du mob)
const BOSS_ATTACK_RANGE = 3.2;
const TALK_RANGE = 3.4;   // < NPC_TALK_RANGE (4)

// --- Bot de référence ---------------------------------------------------------
// Le taux de mort d'un bot dépend autant de sa prudence que du jeu : à règles égales, se reposer
// sous 40 % au lieu de 50 % multiplie les morts par cinq. Ces constantes sont donc FIGÉES :
// l'équilibrage se règle sur le jeu (monstres, prix, XP), jamais ici.
/** Hors combat : s'arrête sous 50 % des PV, repart à 85 %. */
export const REST_BELOW = 0.5;
export const REST_UNTIL = 0.85;
/** En combat sous 20 % : potion si elle est prête, sinon il finit le combat. Il ne fuit jamais. */
export const SURVIVE_BELOW = 0.2;
const DODGE_BELOW = 0.41;
/** Potions : refait le plein sous 2, jusqu'à 5 ; grande potion à partir du niveau 8. */
const POTION_MIN = 2;
const POTION_STOCK = 5;
const MAJOR_FROM = 8;
/** Élite : après un échec, pas de nouvel essai avant 30 min (sinon spirale de morts). */
const ELITE_RETRY_MS = 30 * 60_000;
const SLOTS: GearSlot[] = ['weapon', 'armor'];

const isElite = (type: string): boolean => mobType(type).elite === true;
/** Monstres ordinaires qui lâchent chaque objet (les élites ne se chassent que pour leur quête). */
const DROPPERS: Record<string, string[]> = {};
for (const t of Object.values(MOB_TYPES)) {
  if (!t.elite) for (const d of t.drops) (DROPPERS[d.item] ??= []).push(t.type);
}
const CHAT_LINES = [
  'Quelqu’un a vu la harde de sangliers à l’ouest ?',
  'Je monte en niveau, encore un peu et je pourrai aider le forgeron.',
  'Le village est sûr, les sangliers ne rentrent jamais dans l’enceinte.',
  'Il reste des défenses sur les sangliers abattus ?',
  'Les quêtes du chasseur paient bien, pour un début.',
  'Pense à garder des potions avant de t’éloigner de la clairière.',
];

export function botChatLine(rng: () => number): string {
  return CHAT_LINES[Math.floor(rng() * CHAT_LINES.length) % CHAT_LINES.length];
}

// --- Audit du monde (les bots jouent le rôle de QA vivant) -----------------
export interface AuditPlayer {
  id: string; name: string; x: number; z: number; hp: number; maxHp: number; level: number;
  dead?: boolean; respawnIn?: number; xp?: number; gold?: number;
  quests?: Array<{ id: string; progress: number[]; completedAt?: number }>;
}
export interface AuditMob { id: string; type: string; x: number; z: number; hp: number; maxHp: number; state: string; }
export interface AuditBoss { id: string; x: number; z: number; hp: number; maxHp: number; tier: number; state: string; }
export interface AuditFinding {
  type: string;
  detail: string;
  severity?: 'critical' | 'warn';
  category?: 'world' | 'combat' | 'quest' | 'economy';
}

function finiteNum(v: unknown): boolean { return typeof v === 'number' && Number.isFinite(v); }

/**
 * Invariants du monde observés par les bots : positions finies et bornées, PV valides,
 * états mort/vivant cohérents, quêtes connues et progression dans les bornes, doublons,
 * mobs hors du village, cohérence boss éventuel. Retourne [] si tout est sain.
 * Déterministe et pur -> testé par vitest.
 */
export function auditWorld(
  players: readonly AuditPlayer[],
  mobs: readonly AuditMob[],
  worldRadius: number,
  safeRadius: number,
  boss?: AuditBoss | null,
): AuditFinding[] {
  const out: AuditFinding[] = [];
  const seenPlayers = new Set<string>();
  const seenMobs = new Set<string>();

  for (const p of players) {
    if (seenPlayers.has(p.id)) {
      out.push({ type: 'duplicate_player_id', detail: `doublon joueur ${p.id}`, severity: 'critical', category: 'world' });
    }
    seenPlayers.add(p.id);
    if (!finiteNum(p.x) || !finiteNum(p.z)) {
      out.push({ type: 'player_pos_nan', detail: `${p.id} (${p.name}) position non finie`, severity: 'critical', category: 'world' });
    } else if (Math.hypot(p.x, p.z) > worldRadius + 1) {
      out.push({ type: 'player_out_of_bounds', detail: `${p.id} (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`, severity: 'critical', category: 'world' });
    }
    if (!finiteNum(p.hp) || !finiteNum(p.maxHp) || p.maxHp <= 0) {
      out.push({ type: 'player_hp_invalid', detail: `${p.id} hp=${p.hp} maxHp=${p.maxHp}`, severity: 'critical', category: 'combat' });
    } else if (p.hp < 0 || p.hp > p.maxHp) {
      out.push({ type: 'player_hp_out_of_range', detail: `${p.id} ${p.hp}/${p.maxHp}`, severity: 'critical', category: 'combat' });
    }
    if (p.dead === true && p.hp !== 0) {
      out.push({ type: 'dead_with_hp', detail: `${p.id} mort avec ${p.hp} PV`, severity: 'critical', category: 'combat' });
    }
    if (p.dead === true && p.respawnIn !== undefined && p.respawnIn === 0) {
      out.push({ type: 'dead_stuck', detail: `${p.id} mort avec respawnIn=0`, severity: 'warn', category: 'combat' });
    }
    if (p.dead === false && (p.respawnIn ?? 0) > 0) {
      out.push({ type: 'alive_with_respawn', detail: `${p.id} vivant avec respawnIn=${p.respawnIn}`, severity: 'critical', category: 'combat' });
    }
    if (!finiteNum(p.level) || p.level < 1) {
      out.push({ type: 'player_level_invalid', detail: `${p.id} niveau ${p.level}`, severity: 'critical', category: 'world' });
    }
    if (p.xp !== undefined && (!finiteNum(p.xp) || p.xp < 0)) {
      out.push({ type: 'player_xp_invalid', detail: `${p.id} xp=${p.xp}`, severity: 'warn', category: 'economy' });
    }
    if (p.gold !== undefined && (!finiteNum(p.gold) || p.gold < 0)) {
      out.push({ type: 'player_gold_invalid', detail: `${p.id} gold=${p.gold}`, severity: 'warn', category: 'economy' });
    }
    for (const q of p.quests ?? []) {
      const def = questById(q.id);
      if (!def) {
        out.push({ type: 'quest_unknown', detail: `${p.id} quête ${q.id}`, severity: 'warn', category: 'quest' });
        continue;
      }
      if (q.completedAt !== undefined) continue;
      q.progress.forEach((v, i) => {
        const o = def.objectives[i];
        if (!o) out.push({ type: 'quest_progress_extra', detail: `${q.id}[${i}] sans objectif`, severity: 'warn', category: 'quest' });
        else if (!finiteNum(v) || v < 0 || v > o.count) {
          out.push({ type: 'quest_progress_invalid', detail: `${q.id}[${i}]=${v}/${o.count}`, severity: 'warn', category: 'quest' });
        }
      });
    }
    if (out.length >= 40) break;
  }

  for (const m of mobs) {
    if (seenMobs.has(m.id)) {
      out.push({ type: 'duplicate_mob_id', detail: `doublon mob ${m.id}`, severity: 'critical', category: 'world' });
    }
    seenMobs.add(m.id);
    if (!finiteNum(m.x) || !finiteNum(m.z)) {
      out.push({ type: 'mob_pos_nan', detail: `${m.id} position non finie`, severity: 'critical', category: 'world' });
    } else if (Math.hypot(m.x, m.z) > worldRadius + 1) {
      out.push({ type: 'mob_out_of_bounds', detail: `${m.id} (${m.x.toFixed(1)}, ${m.z.toFixed(1)})`, severity: 'critical', category: 'world' });
    } else if (m.state !== 'dead' && Math.hypot(m.x, m.z) < safeRadius - 0.5) {
      out.push({ type: 'mob_in_village', detail: `${m.id} à ${Math.hypot(m.x, m.z).toFixed(1)} u du centre`, severity: 'critical', category: 'world' });
    }
    if (!finiteNum(m.hp) || m.hp < 0 || m.hp > m.maxHp) {
      out.push({ type: 'mob_hp_invalid', detail: `${m.id} ${m.hp}/${m.maxHp}`, severity: 'critical', category: 'combat' });
    }
    if (m.state === 'dead' && m.hp !== 0) {
      out.push({ type: 'dead_mob_with_hp', detail: `${m.id} ${m.hp} PV`, severity: 'critical', category: 'combat' });
    }
    if (out.length >= 80) break;
  }

  if (boss) {
    if (!finiteNum(boss.x) || !finiteNum(boss.z)) {
      out.push({ type: 'boss_pos_nan', detail: `${boss.id} position non finie`, severity: 'critical', category: 'combat' });
    } else if (Math.hypot(boss.x, boss.z) > worldRadius + 1) {
      out.push({ type: 'boss_out_of_bounds', detail: `${boss.id} (${boss.x.toFixed(1)}, ${boss.z.toFixed(1)})`, severity: 'critical', category: 'world' });
    }
    if (!finiteNum(boss.hp) || !finiteNum(boss.maxHp) || boss.hp < 0 || boss.hp > boss.maxHp || boss.maxHp <= 0) {
      out.push({ type: 'boss_hp_invalid', detail: `${boss.id} ${boss.hp}/${boss.maxHp}`, severity: 'critical', category: 'combat' });
    }
    if (!finiteNum(boss.tier) || boss.tier < 1) {
      out.push({ type: 'boss_tier_invalid', detail: `${boss.id} tier=${boss.tier}`, severity: 'warn', category: 'combat' });
    }
  }
  return out;
}

// --- Télémétrie & signaux structurés pour le triage ----------------------
export interface BotReportBotInput {
  name: string;
  level: number;
  xp: number;
  gold: number;
  hp: number;
  maxHp: number;
  dead: boolean;
  kills: number;
  deaths: number;
  questsDone: number;
  potions: number;
  skills?: number;
  dodges?: number;
  shopBuys?: number;
  bossHits?: number;
  damageDealt?: number;
  damageTaken?: number;
  distance: number;
  items: Record<string, number>;
  quests?: Array<{ id: string; done: boolean }>;
}

export interface ServerPerfSnapshot {
  tickAvgMs: number;
  tickMaxMs: number;
  slowTicks: number;
  wsPeakPlayers: number;
  wsInvalidMsgs: number;
  wsRateLimited: number;
}

export interface TelemetrySignal {
  code: string;
  severity: 'warn' | 'info';
  category: 'perf' | 'combat' | 'economy' | 'quest' | 'coverage';
  summary: string;
  evidence: string;
  suggestedFiles: string[];
}

export interface BotsTelemetrySummary {
  perf: ServerPerfSnapshot;
  combat: {
    kills: number;
    deaths: number;
    skills: number;
    dodges: number;
    potionsUsed: number;
    bossHits: number;
    damageDealt: number;
    damageTaken: number;
  };
  economy: {
    totalGold: number;
    totalPotions: number;
    shopBuys: number;
    topHoardedItem: { id: string; maxStack: number; total: number } | null;
  };
  coverage: {
    inGameBots: boolean;
    combatActive: boolean;
    skillsUsed: boolean;
    dodgeUsed: boolean;
    potionUsed: boolean;
    shopUsed: boolean;
    questsProgressed: boolean;
    bossEnabled: boolean;
    bossEngaged: boolean;
    deathsOccurred: boolean;
  };
  signals: TelemetrySignal[];
}

/**
 * Agrège de manière déterministe les métriques combat/économie/perf/couverture
 * et dégage des signaux actionnables (sans générer de faux positifs d'anomalie).
 */
export function buildBotsTelemetry(
  bots: readonly BotReportBotInput[],
  uptimeMs: number,
  bossEnabled: boolean,
  perf: Partial<ServerPerfSnapshot> = {},
): BotsTelemetrySummary {
  const safePerf: ServerPerfSnapshot = {
    tickAvgMs: Math.round((perf.tickAvgMs ?? 0) * 100) / 100,
    tickMaxMs: Math.round((perf.tickMaxMs ?? 0) * 100) / 100,
    slowTicks: perf.slowTicks ?? 0,
    wsPeakPlayers: perf.wsPeakPlayers ?? bots.length,
    wsInvalidMsgs: perf.wsInvalidMsgs ?? 0,
    wsRateLimited: perf.wsRateLimited ?? 0,
  };

  let kills = 0, deaths = 0, skills = 0, dodges = 0, potionsUsed = 0;
  let bossHits = 0, damageDealt = 0, damageTaken = 0;
  let totalGold = 0, totalPotions = 0, shopBuys = 0, questsCompleted = 0;
  const itemAgg = new Map<string, { total: number; maxStack: number }>();

  for (const b of bots) {
    kills += b.kills ?? 0;
    deaths += b.deaths ?? 0;
    skills += b.skills ?? 0;
    dodges += b.dodges ?? 0;
    potionsUsed += b.potions ?? 0;
    bossHits += b.bossHits ?? 0;
    damageDealt += b.damageDealt ?? 0;
    damageTaken += b.damageTaken ?? 0;
    totalGold += b.gold ?? 0;
    for (const potion of Object.keys(POTIONS)) totalPotions += b.items?.[potion] ?? 0;
    shopBuys += b.shopBuys ?? 0;
    questsCompleted += (b.quests ?? []).filter((q) => q.done).length || b.questsDone || 0;
    for (const [id, count] of Object.entries(b.items ?? {})) {
      const cur = itemAgg.get(id) ?? { total: 0, maxStack: 0 };
      cur.total += count;
      if (count > cur.maxStack) cur.maxStack = count;
      itemAgg.set(id, cur);
    }
  }

  let topHoardedItem: { id: string; maxStack: number; total: number } | null = null;
  for (const [id, agg] of itemAgg.entries()) {
    if (!topHoardedItem || agg.maxStack > topHoardedItem.maxStack) {
      topHoardedItem = { id, maxStack: agg.maxStack, total: agg.total };
    }
  }

  const coverage = {
    inGameBots: bots.length > 0,
    combatActive: kills > 0,
    skillsUsed: skills > 0,
    dodgeUsed: dodges > 0,
    potionUsed: potionsUsed > 0,
    shopUsed: shopBuys > 0,
    questsProgressed: questsCompleted > 0,
    bossEnabled,
    bossEngaged: bossHits > 0,
    deathsOccurred: deaths > 0,
  };

  const signals: TelemetrySignal[] = [];
  if (safePerf.slowTicks >= 5 || safePerf.tickMaxMs > 45) {
    signals.push({
      code: 'server_tick_slow',
      severity: 'warn',
      category: 'perf',
      summary: `Ticks serveur lents : max ${safePerf.tickMaxMs} ms (${safePerf.slowTicks} lents)`,
      evidence: `tickAvgMs=${safePerf.tickAvgMs}, tickMaxMs=${safePerf.tickMaxMs}, slowTicks=${safePerf.slowTicks}`,
      suggestedFiles: ['server/src/engine.ts', 'server/cloudflare/src/engine.ts'],
    });
  }
  // Un palier d'équipement demande jusqu'à 30 matériaux : une pile ne signale un butin sans usage qu'au-delà de 100.
  if (topHoardedItem && topHoardedItem.maxStack > 100) {
    signals.push({
      code: 'economy_item_hoarding',
      severity: 'info',
      category: 'economy',
      summary: `Accumulation élevée d'objet (${topHoardedItem.id} jusqu'à ×${topHoardedItem.maxStack}, total ${topHoardedItem.total})`,
      evidence: `item=${topHoardedItem.id}, maxStack=${topHoardedItem.maxStack}, totalGold=${totalGold}`,
      suggestedFiles: ['server/src/gameplay.ts', 'server/cloudflare/src/gameplay.ts'],
    });
  }
  // Le bot de référence meurt 0,5 à 3 fois par heure : zéro mort n'est anormal qu'après 8 heures-bot.
  if (uptimeMs * bots.length >= 8 * 3_600_000 && kills >= 50 && deaths === 0) {
    signals.push({
      code: 'combat_zero_deaths',
      severity: 'info',
      category: 'combat',
      summary: `${kills} kills sans aucune mort en ${Math.round((uptimeMs * bots.length) / 3_600_000)} heures-bot (attendu : 0,5 à 3 morts par heure)`,
      evidence: `kills=${kills}, deaths=${deaths}, potionsUsed=${potionsUsed}`,
      suggestedFiles: ['server/src/mobs.ts', 'server/src/combat.ts'],
    });
  }
  if (uptimeMs >= 120_000 && bots.length > 0 && kills === 0 && questsCompleted === 0) {
    signals.push({
      code: 'bots_inactive_progression',
      severity: 'warn',
      category: 'coverage',
      summary: 'Aucun kill ni quête complétée après >2 min de jeu des bots habitants',
      evidence: `uptimeMs=${uptimeMs}, bots=${bots.length}, kills=${kills}`,
      suggestedFiles: ['server/src/bots.ts', 'server/src/engine.ts'],
    });
  }
  if (bossEnabled && uptimeMs >= 180_000 && bossHits === 0 && bots.length > 0) {
    signals.push({
      code: 'boss_never_engaged',
      severity: 'info',
      category: 'coverage',
      summary: 'Boss activé mais jamais attaqué par les bots habitants',
      evidence: `bossEnabled=true, bossHits=${bossHits}`,
      suggestedFiles: ['server/src/bots.ts'],
    });
  }

  return {
    perf: safePerf,
    combat: { kills, deaths, skills, dodges, potionsUsed, bossHits, damageDealt, damageTaken },
    economy: { totalGold, totalPotions, shopBuys, topHoardedItem },
    coverage,
    signals,
  };
}

// --- Télémétrie d'équilibrage --------------------------------------------------
// Compteurs bruts tenus par le moteur pour chaque bot, cumulés sur toutes ses vies (un bot
// renaît au niveau 1 quand il a épuisé le contenu). `buildBalance` en tire les indicateurs
// comparés aux fourchettes de scripts/bots/balance-targets.json. Durées en ms de jeu VIVANT.
export interface BotLife {
  /** Instant (ms de la vie en cours) où chaque niveau a été atteint (indice = niveau) et chaque palier obtenu (`weapon2`…). */
  levelAt: number[];
  gearAt: Record<string, number>;
}
export interface BotBalance extends BotLife {
  /** Vie en cours, toutes vies, en combat (un monstre le poursuit), au repos. */
  ms: { life: number; total: number; fight: number; rest: number };
  xp: { mob: number; quest: number };
  goldIn: { mob: number; quest: number; sale: number };
  /** `rebirth` = or abandonné à la renaissance : gagné − sorti = porté, toujours. */
  goldOut: { potion: number; gear: number; death: number; rebirth: number };
  /** Potions trouvées sur les monstres (élites). Les achats sont dans `BotStats.shopBuys`. */
  potionsLooted: number;
  /** Temps passé et morts par zone (`plaine` hors zone), morts et kills par type de monstre. */
  zoneMs: Record<string, number>;
  deathsZone: Record<string, number>;
  deathsBy: Record<string, number>;
  killsBy: Record<string, number>;
  /**
   * Duels par type : monstre engagé à pleine vie, tué seul, sans qu'un autre monstre ait blessé
   * le bot entre-temps. `ms` = durées cumulées, `lost` = parts des PV max perdues cumulées.
   */
  duels: Record<string, { n: number; ms: number; lost: number }>;
  /** Plus grosse pile d'un objet jamais portée ; téléportations anti-blocage. */
  maxStack: number;
  stuck: number;
  /** Vies terminées (contenu épuisé), les 20 dernières, avec leur durée. */
  lives: Array<BotLife & { ms: number }>;
}

export function newBotBalance(): BotBalance {
  return {
    levelAt: [], gearAt: {}, ms: { life: 0, total: 0, fight: 0, rest: 0 },
    xp: { mob: 0, quest: 0 }, goldIn: { mob: 0, quest: 0, sale: 0 }, goldOut: { potion: 0, gear: 0, death: 0, rebirth: 0 },
    potionsLooted: 0, zoneMs: {}, deathsZone: {}, deathsBy: {}, killsBy: {}, duels: {},
    maxStack: 0, stuck: 0, lives: [],
  };
}

/**
 * Compteurs relus d'une sauvegarde du monde, en COPIE (le moteur les modifie en place). Forme
 * inattendue : `null` (le bot repart de zéro), jamais de plantage du tick.
 */
export function readBotBalance(raw: unknown): BotBalance | null {
  const same = (want: unknown, got: unknown): boolean => typeof want === typeof got && Array.isArray(want) === Array.isArray(got)
    && (typeof want !== 'object' || want === null || Array.isArray(want)
      || (got !== null && Object.keys(want).every((k) => same((want as Record<string, unknown>)[k], (got as Record<string, unknown>)[k]))));
  return same(newBotBalance(), raw) ? (JSON.parse(JSON.stringify(raw)) as BotBalance) : null;
}

export interface BalanceInput {
  bots: Array<{ kills: number; deaths: number; potions: number; shopBuys: number; balance: BotBalance }>;
  /** Par zone : sommes des relevés de la passe de densité (monstres ordinaires vivants, emplacements, chasseurs). */
  zones: Record<string, { alive: number; slots: number; hunters: number; samples: number }>;
}

/** Indicateurs d'équilibrage (docs/GAMEPLAY.md). Taux par heure de jeu vivant et par bot ; durées en heures sauf mention. */
export interface BalanceReport {
  bots: number;
  /** Heures-bot mesurées, vies terminées (contenu épuisé). */
  hours: number;
  lives: number;
  killsPerHour: number;
  deathsPerHour: number;
  xpPerHour: number;
  /** Part de l'XP venue des quêtes, du temps passé au repos, en combat (0..1). */
  questXpShare: number;
  restShare: number;
  fightShare: number;
  potionsUsedPerHour: number;
  potionsBoughtPerHour: number;
  potionsLootedPerHour: number;
  /** Or par bot et par heure, par source et par puits ; `spentRatio` = dépensé / gagné. */
  gold: { mob: number; quest: number; sale: number; potion: number; gear: number; death: number; spentRatio: number };
  maxStack: number;
  stuck: number;
  /** Médianes : niveau 10 atteint, niveau maximal atteint, contenu épuisé. null = jamais observé. */
  level10H: number | null;
  capH: number | null;
  doneH: number | null;
  /** Par niveau (clé) : durée médiane du niveau, en minutes, sur les `n` vies qui l'ont franchi. */
  levels: Record<string, { n: number; minutes: number }>;
  /** Heure médiane d'obtention de chaque palier d'équipement. */
  gear: Record<string, number>;
  zones: Record<string, {
    hours: number; deaths: number; deathsPerHour: number;
    /** Moyennes des relevés : monstres ordinaires vivants, emplacements (dont ajoutés par la densité), chasseurs. */
    alive: number; slots: number; added: number; hunters: number; aliveRatio: number;
  }>;
  /** Par type de monstre vaincu ou meurtrier. En duel (cf. `BotBalance.duels`) : temps pour tuer (s), part des PV max perdus (0..1). */
  mobs: Record<string, { level: number; elite: boolean; kills: number; deaths: number; duels: number; ttkS: number | null; hpLost: number | null }>;
}

const r2 = (v: number): number => Math.round(v * 100) / 100;
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  return r2(s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2);
}

/** Agrège les compteurs d'un ou plusieurs mondes (la simulation en joue plusieurs en parallèle). Pur. */
export function buildBalance(worlds: readonly BalanceInput[]): BalanceReport {
  const bots = worlds.flatMap((w) => w.bots);
  const sum = (f: (b: BalanceInput['bots'][number]) => number): number => bots.reduce((n, b) => n + f(b), 0);
  const totalMs = sum((b) => b.balance.ms.total);
  const hours = totalMs / 3_600_000;
  const perHour = (v: number): number => (hours > 0 ? r2(v / hours) : 0);
  const share = (v: number, of: number): number => (of > 0 ? r2(v / of) : 0);
  const H = (ms: number): number => ms / 3_600_000;
  const xpMob = sum((b) => b.balance.xp.mob);
  const xpQuest = sum((b) => b.balance.xp.quest);
  const goldIn = sum((b) => b.balance.goldIn.mob + b.balance.goldIn.quest + b.balance.goldIn.sale);
  const goldOut = sum((b) => b.balance.goldOut.potion + b.balance.goldOut.gear + b.balance.goldOut.death);
  const done = bots.flatMap((b) => b.balance.lives);
  const lives: BotLife[] = [...done, ...bots.map((b) => b.balance)];

  const levels: BalanceReport['levels'] = {};
  for (let level = 1; level < MAX_LEVEL; level += 1) {
    const minutes = lives.filter((v) => v.levelAt[level + 1] !== undefined).map((v) => (v.levelAt[level + 1] - v.levelAt[level]) / 60_000);
    if (minutes.length > 0) levels[level] = { n: minutes.length, minutes: median(minutes)! };
  }
  const reached = (level: number): number | null => median(lives.filter((v) => v.levelAt[level] !== undefined).map((v) => H(v.levelAt[level])));
  const gear: BalanceReport['gear'] = {};
  for (const key of [...new Set(lives.flatMap((v) => Object.keys(v.gearAt)))].sort()) {
    gear[key] = median(lives.filter((v) => v.gearAt[key] !== undefined).map((v) => H(v.gearAt[key])))!;
  }

  const zones: BalanceReport['zones'] = {};
  for (const z of ZONES) {
    const zoneHours = H(sum((b) => b.balance.zoneMs[z.id] ?? 0));
    const deaths = sum((b) => b.balance.deathsZone[z.id] ?? 0);
    const seen = worlds.map((w) => w.zones[z.id]).filter((v) => v !== undefined);
    const n = seen.reduce((t, v) => t + v.samples, 0);
    const mean = (f: (v: BalanceInput['zones'][string]) => number): number => (n > 0 ? seen.reduce((t, v) => t + f(v), 0) / n : 0);
    const base = z.spawns.reduce((t, sp) => t + (isElite(sp.type) ? 0 : sp.count), 0);
    zones[z.id] = {
      hours: r2(zoneHours), deaths, deathsPerHour: zoneHours > 0 ? r2(deaths / zoneHours) : 0,
      alive: r2(mean((v) => v.alive)), slots: r2(mean((v) => v.slots)), added: r2(Math.max(0, mean((v) => v.slots) - base)),
      hunters: r2(mean((v) => v.hunters)), aliveRatio: share(mean((v) => v.alive), mean((v) => v.slots)),
    };
  }

  const mobs: BalanceReport['mobs'] = {};
  for (const t of Object.values(MOB_TYPES)) {
    const kills = sum((b) => b.balance.killsBy[t.type] ?? 0);
    const deaths = sum((b) => b.balance.deathsBy[t.type] ?? 0);
    if (kills === 0 && deaths === 0) continue;
    const n = sum((b) => b.balance.duels[t.type]?.n ?? 0);
    mobs[t.type] = {
      level: t.level, elite: t.elite === true, kills, deaths, duels: n,
      ttkS: n > 0 ? r2(sum((b) => b.balance.duels[t.type]?.ms ?? 0) / n / 1000) : null,
      hpLost: n > 0 ? r2(sum((b) => b.balance.duels[t.type]?.lost ?? 0) / n) : null,
    };
  }

  return {
    bots: bots.length, hours: r2(hours), lives: done.length,
    killsPerHour: perHour(sum((b) => b.kills)), deathsPerHour: perHour(sum((b) => b.deaths)), xpPerHour: perHour(xpMob + xpQuest),
    questXpShare: share(xpQuest, xpMob + xpQuest),
    restShare: share(sum((b) => b.balance.ms.rest), totalMs), fightShare: share(sum((b) => b.balance.ms.fight), totalMs),
    potionsUsedPerHour: perHour(sum((b) => b.potions)), potionsBoughtPerHour: perHour(sum((b) => b.shopBuys)),
    potionsLootedPerHour: perHour(sum((b) => b.balance.potionsLooted)),
    gold: {
      mob: perHour(sum((b) => b.balance.goldIn.mob)), quest: perHour(sum((b) => b.balance.goldIn.quest)), sale: perHour(sum((b) => b.balance.goldIn.sale)),
      potion: perHour(sum((b) => b.balance.goldOut.potion)), gear: perHour(sum((b) => b.balance.goldOut.gear)), death: perHour(sum((b) => b.balance.goldOut.death)),
      spentRatio: share(goldOut, goldIn),
    },
    maxStack: Math.max(0, ...bots.map((b) => b.balance.maxStack)), stuck: sum((b) => b.balance.stuck),
    level10H: reached(10), capH: reached(MAX_LEVEL), doneH: median(done.map((v) => H(v.ms))),
    levels, gear, zones, mobs,
  };
}

function toward(fromX: number, fromZ: number, toX: number, toZ: number): { dx: number; dz: number } {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const d = Math.hypot(dx, dz);
  if (d < 0.0001) return { dx: 0, dz: 0 };
  return { dx: dx / d, dz: dz / d };
}

function nearestMob(self: BotWorldView['self'], mobs: readonly BotMobView[]): BotMobView | null {
  let best: BotMobView | null = null;
  let bestD = Infinity;
  for (const m of mobs) {
    if (m.state === 'dead' || m.hp <= 0) continue;
    const d = Math.hypot(m.x - self.x, m.z - self.z);
    if (d < bestD) { bestD = d; best = m; }
  }
  return best;
}

/** Surplus à revendre : tout sauf les potions, les objectifs de quête en cours et les matériaux des deux prochains paliers. */
function surplus(view: BotWorldView, gear: Gear): { value: number; items: Array<{ item: string; count: number }> } {
  const keep: Record<string, number> = {};
  for (const q of view.quests) {
    if (!q.accepted || q.completed) continue;
    for (const o of questById(q.id)?.objectives ?? []) if (o.kind === 'collect' || o.kind === 'deliver') keep[o.target] = (keep[o.target] ?? 0) + o.count;
  }
  for (const slot of SLOTS) {
    for (const g of [nextGear(slot, gear[slot]), nextGear(slot, gear[slot] + 1)]) {
      for (const m of g?.mats ?? []) keep[m.id] = (keep[m.id] ?? 0) + m.count;
    }
  }
  let value = 0;
  const items: Array<{ item: string; count: number }> = [];
  for (const [item, n] of Object.entries(view.items)) {
    const count = n - (keep[item] ?? 0);
    if (count <= 0 || !SELL[item] || item.startsWith('potion')) continue;
    value += count * SELL[item];
    items.push({ item, count });
  }
  return { value, items };
}

let grid: ExploreGrid | null = null;
/** Centre de la cellule inexplorée de la zone la plus proche (même grille que le moteur). */
function nearestUnexplored(self: { x: number; z: number }, explored: Uint8Array, zoneId: string): { x: number; z: number } | null {
  const g = (grid ??= makeExploreGrid(ZONES, WORLD_RADIUS));
  const k = g.zones.findIndex((z) => z.id === zoneId);
  let best: { x: number; z: number } | null = null;
  let bestD = Infinity;
  for (let idx = 0; idx < g.cellZone.length; idx += 1) {
    if (g.cellZone[idx] !== k || isExplored(explored, idx)) continue;
    const x = -g.radius + ((idx % g.n) + 0.5) * EXPLORE_CELL;
    const z = -g.radius + (Math.floor(idx / g.n) + 0.5) * EXPLORE_CELL;
    const d = Math.hypot(x - self.x, z - self.z);
    if (d < bestD) { bestD = d; best = { x, z }; }
  }
  return best;
}

/**
 * Une décision du bot de référence. Ordre des priorités (comme un joueur raisonnable) :
 * riposte (potion sous 20 %, jamais de fuite) > repos sous 50 % > renaissance (contenu épuisé) >
 * courses (vendre, améliorer, potions) > quête à rendre > quête à prendre > boss éventuel >
 * chasse (objectifs de quête et matériaux d'abord, élite de quête en dernier) > exploration.
 * `rng` est injecté pour rester déterministe en test.
 */
export function botTick(
  view: BotWorldView,
  memory: BotMemory,
  now: number,
  rng: () => number,
): { action: BotAction; memory: BotMemory } {
  const mem: BotMemory = { ...memory, nextDodgeAt: memory.nextDodgeAt ?? 0 };
  const self = view.self;
  const action: BotAction = { move: { dx: 0, dz: 0 } };
  const done = (): { action: BotAction; memory: BotMemory } => ({ action, memory: mem });

  // Distance parcourue (stats de session).
  if (Number.isFinite(mem.lastX)) mem.distance += Math.hypot(self.x - mem.lastX, self.z - mem.lastZ);
  mem.lastX = self.x;
  mem.lastZ = self.z;

  if (self.dead) {
    mem.targetId = null;
    mem.npcGoal = null;
    mem.resting = false;
    mem.errand = null;
    return done();
  }

  const hpRatio = self.maxHp > 0 ? self.hp / self.maxHp : 1;
  const gear = self.gear ?? { weapon: 0, armor: 0 };
  const have = (id: string): number => view.items[id] ?? 0;
  const potions = have('potion-soin') + have('potion-majeure');
  const range = (t: { x: number; z: number }): number => Math.hypot(t.x - self.x, t.z - self.z);
  /** Marche jusqu'à portée de voix : vrai une fois arrivé. */
  const reach = (npc: { x: number; z: number }): boolean => {
    if (range(npc) <= TALK_RANGE) return true;
    action.move = toward(self.x, self.z, npc.x, npc.z);
    return false;
  };

  /** Combat contre l'un des monstres donnés : cible gardée d'une décision à l'autre, approche, frappe. */
  const hunt = (pick: readonly BotMobView[]): { action: BotAction; memory: BotMemory } => {
    let target = mem.targetId ? pick.find((m) => m.id === mem.targetId && m.state !== 'dead' && m.hp > 0) ?? null : null;
    const nearest = nearestMob(self, pick);
    // Cible collante abandonnée si un mob est nettement plus proche : sinon un bot
    // téléporté/réapparu repart vers sa cible d'origine à travers tout le monde
    // (ou presse une frontière verrouillée) au lieu de chasser sur place.
    if (!target || (nearest && nearest.id !== target.id && range(target) > range(nearest) + 15)) target = nearest;
    mem.targetId = target?.id ?? null;
    if (!target) {
      // Pas de mob visible : on se dirige vers la zone d'apparition (anneau autour du village).
      const angle = rng() * Math.PI * 2;
      const r = view.safeRadius + 6;
      action.move = toward(self.x, self.z, Math.cos(angle) * r, Math.sin(angle) * r);
      return done();
    }
    if (range(target) > ATTACK_RANGE) {
      action.move = toward(self.x, self.z, target.x, target.z);
      return done();
    }
    // À portée : esquive occasionnelle sous pression, compétence si prête, sinon attaque de base.
    action.target = target.id;
    if (hpRatio < DODGE_BELOW && now >= (mem.nextDodgeAt ?? 0)) {
      action.attack = 'dodge';
      mem.nextDodgeAt = now + 10_000;
    } else if (now >= mem.nextSkillAt) {
      action.attack = 'skill';
      mem.nextSkillAt = now + 4500;
      mem.nextAttackAt = now + 500;
    } else if (now >= mem.nextAttackAt) {
      action.attack = 'basic';
      mem.nextAttackAt = now + 520;
    }
    // Chat occasionnel (les vrais joueurs voient les bots vivre).
    if (now >= mem.nextChatAt) {
      action.chat = botChatLine(rng);
      mem.nextChatAt = now + 45_000 + rng() * 60_000;
    }
    return done();
  };

  // 1) Attaqué : riposte AVANT toute course ou remise de quête. Sous 20 %, potion si elle est
  // prête ; sinon il finit le combat, et ne retentera pas l'élite qui le domine avant 30 min.
  const attackers = view.mobs.filter((m) => m.targetId === self.id && (m.state === 'chase' || m.state === 'windup'));
  if (attackers.length > 0) {
    action.doing = 'fight';
    if (hpRatio < SURVIVE_BELOW) {
      if (potions > 0 && now >= (self.potionReadyAt ?? 0)) {
        // Grande potion s'il manque beaucoup de PV ou s'il ne reste qu'elle.
        action.usePotion = have('potion-majeure') > 0 && (self.maxHp - self.hp >= 90 || have('potion-soin') === 0) ? 'potion-majeure' : 'potion-soin';
      } else {
        for (const m of attackers) if (isElite(m.type)) mem.eliteBan = { ...mem.eliteBan, [m.type]: now + ELITE_RETRY_MS };
      }
    }
    return hunt(attackers);
  }

  // Boss actif (désactivé en production) : objectif prioritaire des bots niveau >= 2 en bonne santé.
  // Seuil à 40 % : sous les frappes du boss, l'équilibre PV d'un bot qui encaisse plafonne vers
  // 37-45 % — un seuil à 50 % ne serait jamais franchi au moment d'engager.
  // shortcut: sous 40 % près d'un boss, le bot se repose sur place au lieu de s'écarter ; à revoir si le boss revient.
  const activeBoss = view.boss && view.boss.hp > 0 ? view.boss : null;
  const bossPreferred = activeBoss !== null && self.level >= 2 && hpRatio >= 0.4;

  // 2) Repos hors combat : un joueur s'assoit, la régénération fait le reste.
  if (!bossPreferred && (mem.resting || hpRatio < REST_BELOW)) {
    mem.resting = hpRatio < REST_UNTIL;
    if (mem.resting) {
      action.doing = 'rest';
      return done();
    }
  }

  // Route barrée par une zone verrouillée ou un obstacle pile en face : tout se joint en ligne droite depuis le village
  // (tests/geography.test.ts), il y repasse.
  if (mem.detour) {
    if (Math.hypot(self.x, self.z) > view.safeRadius) {
      action.move = toward(self.x, self.z, 0, 0);
      return done();
    }
    mem.detour = false;
  }

  // 3) Contenu épuisé (niveau maximal, quêtes finies, équipement complet) : un bot au plafond ne
  // mesure plus rien et encombre la dernière zone. Il repart du niveau 1.
  if (self.level >= MAX_LEVEL && SLOTS.every((slot) => !nextGear(slot, gear[slot]))
    && view.quests.length > 0 && view.quests.every((q) => q.completed || questById(q.id)?.daily)) {
    action.rebirth = true;
    return done();
  }

  // 4) Courses : vendre le surplus, améliorer l'équipement, refaire le plein de potions.
  const npcOf = (id: string): { id: string; x: number; z: number } | undefined => view.npcs.find((n) => n.id === id);
  const shopNear = (at: { x: number; z: number }): { npc: { id: string; x: number; z: number }; items: BotShopView['items'] } | null => {
    let best: { npc: { id: string; x: number; z: number }; items: BotShopView['items'] } | null = null;
    for (const s of view.shops ?? []) {
      const npc = npcOf(s.npc);
      if (npc && (!best || Math.hypot(npc.x - at.x, npc.z - at.z) < Math.hypot(best.npc.x - at.x, best.npc.z - at.z))) best = { npc, items: s.items };
    }
    return best;
  };
  const smith = npcOf(GEAR_NPC);
  // L'équipement se fait au village : on y vend aussi, chez la marchande voisine de la forgeronne.
  const shop = shopNear(mem.errand === 'gear' && smith ? smith : self);
  if (shop) {
    const extra = surplus(view, gear);
    const gold = view.gold ?? 0;
    const upgradable = smith ? SLOTS.filter((slot) => {
      const g = nextGear(slot, gear[slot]);
      return g !== null && self.level >= g.minLevel && gold + extra.value >= g.gold && g.mats.every((m) => have(m.id) >= m.count);
    }) : [];
    const potion = self.level >= MAJOR_FROM ? 'potion-majeure' : 'potion-soin';
    const price = shop.items.find((e) => e.item === potion)?.price ?? Infinity;
    if (!mem.errand) {
      if (upgradable.length > 0) mem.errand = 'gear';
      else if (potions < POTION_MIN && gold + extra.value >= 3 * price) mem.errand = 'potions';
      else if (extra.value >= 30 + 12 * self.level) mem.errand = 'sell';
    }
    if (mem.errand) {
      const seller = mem.errand === 'gear' && smith ? shopNear(smith)!.npc : shop.npc;
      mem.npcGoal = seller.id;
      if (extra.items.length > 0) {
        if (reach(seller)) action.sell = { npc: seller.id, items: extra.items };
        return done();
      }
      if (mem.errand === 'gear' && smith && upgradable.length > 0) {
        if (reach(smith)) action.upgrade = upgradable;
        return done();
      }
      if (potions < POTION_STOCK && gold >= price) {
        if (reach(seller)) { action.talk = seller.id; action.buy = { item: potion, npc: seller.id }; }
        return done();
      }
      mem.errand = null;
    }
  }

  // 5) Quête à rendre (objectifs remplis, receveur atteignable).
  const ready = view.quests.find((q) => q.accepted && q.ready && !q.completed && npcOf(q.turnIn));
  if (ready) {
    const npc = npcOf(ready.turnIn)!;
    mem.npcGoal = npc.id;
    if (reach(npc)) { action.talk = npc.id; action.turnIn = ready.id; }
    return done();
  }

  // 6) Quête disponible à accepter (le donneur le plus proche d'abord).
  let offer: BotQuestView | null = null;
  let giver: { id: string; x: number; z: number } | null = null;
  for (const q of view.quests) {
    if (q.accepted || q.completed || !q.available) continue;
    const npc = npcOf(q.giver);
    if (npc && (!giver || range(npc) < range(giver))) { giver = npc; offer = q; }
  }
  if (offer && giver) {
    mem.npcGoal = giver.id;
    if (reach(giver)) { action.talk = giver.id; action.accept = offer.id; }
    return done();
  }
  mem.npcGoal = null;

  // 7) Boss : avant, il n'était visé que sans aucun mob en vue — or des mobs vivent toujours
  // quelque part dans le monde : la branche était inatteignable et bossEngaged restait faux.
  if (bossPreferred && activeBoss) {
    mem.targetId = null;
    const db = range(activeBoss);
    if ((activeBoss.windupIn ?? 0) > 0 && (activeBoss.windupIn ?? 0) < 900 && db < 5 && now >= (mem.nextDodgeAt ?? 0)) {
      action.attack = 'dodge';
      action.move = toward(activeBoss.x, activeBoss.z, self.x, self.z);
      mem.nextDodgeAt = now + 9000;
      return done();
    }
    if (db > BOSS_ATTACK_RANGE) {
      action.move = toward(self.x, self.z, activeBoss.x, activeBoss.z);
      return done();
    }
    if (now >= mem.nextSkillAt) {
      action.attack = 'skill';
      mem.nextSkillAt = now + 4500;
      mem.nextAttackAt = now + 500;
    } else if (now >= mem.nextAttackAt) {
      action.attack = 'basic';
      mem.nextAttackAt = now + 520;
    }
    return done();
  }

  // 8) Chasse : d'abord ce dont il a besoin (objectifs de quête, matériaux du prochain palier),
  // jamais plus d'un niveau au-dessus du sien.
  const need = new Set<string>();
  let trip: { x: number; z: number } | null = null; // lieu-dit à visiter le plus proche
  for (const q of view.quests) {
    if (!q.accepted || q.completed) continue;
    questById(q.id)?.objectives.forEach((o, i) => {
      if (o.kind === 'visit' && (q.progress?.[i] ?? 0) < o.count) {
        const poi = POIS.find((p) => p.id === o.target);
        if (poi && (!trip || range(poi) < range(trip))) trip = poi;
      }
      if (o.kind === 'kill' && (q.progress?.[i] ?? 0) < o.count) need.add(o.target);
      if (o.kind === 'collect' && have(o.target) < o.count) for (const t of DROPPERS[o.target] ?? []) need.add(t);
    });
  }
  for (const slot of SLOTS) {
    const g = nextGear(slot, gear[slot]);
    if (!g || self.level < g.minLevel) continue;
    for (const m of g.mats) if (have(m.id) < m.count) for (const t of DROPPERS[m.id] ?? []) need.add(t);
  }
  if (trip) {
    const { x, z }: { x: number; z: number } = trip;
    action.move = toward(self.x, self.z, x, z);
    return done();
  }
  const normal = (m: BotMobView): boolean => !isElite(m.type) && m.level <= self.level + 1;
  let pick = view.mobs.filter((m) => need.has(m.type) && normal(m));
  // Élite de quête : seulement quand il ne reste que lui, dès le niveau de sa quête, avec deux
  // potions et après un repos complet.
  if (pick.length === 0) {
    const elites = view.mobs.filter((m) => need.has(m.type) && isElite(m.type) && self.level >= m.level - 1 && now >= (mem.eliteBan?.[m.type] ?? 0));
    if (elites.length > 0 && potions >= 2) {
      if (hpRatio < REST_UNTIL) {
        mem.resting = true;
        action.doing = 'rest';
        return done();
      }
      pick = elites;
    }
  }
  // 9) Exploration : la zone suivante de son niveau est verrouillée, il parcourt la précédente.
  if (pick.length === 0 && view.explored) {
    const unlocked = view.unlocked ?? [];
    const locked = ZONES.find((z) => z.from && !unlocked.includes(z.id) && unlocked.includes(z.from) && self.level >= z.levelMin - 1);
    const spot = locked ? nearestUnexplored(self, view.explored, locked.from!) : null;
    if (spot) {
      action.move = toward(self.x, self.z, spot.x, spot.z);
      return done();
    }
  }
  // Sinon, les monstres de son niveau (−2 à +1), à défaut ceux qui rapportent encore de l'XP.
  if (pick.length === 0) pick = view.mobs.filter((m) => normal(m) && m.level >= self.level - 2);
  if (pick.length === 0) pick = view.mobs.filter((m) => normal(m) && xpFactor(self.level, m.level) > 0);
  if (pick.length === 0) pick = view.mobs.filter(normal);
  return hunt(pick);
}
