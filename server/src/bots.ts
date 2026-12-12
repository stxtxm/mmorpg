// Bots « habitants » du monde : IA pure et testable, jouée PAR LE SERVEUR (pas de
// navigateur, pas de workflow GitHub requis). Ils apparaissent comme des joueurs
// normaux, chassent les mobs, font les quêtes du village, achètent des potions,
// esquivent en combat et publient des signaux télémétriques riches pour le triage.
// IMPORTANT : server/cloudflare/src/bots.ts doit rester IDENTIQUE (test de parité).

import { DAILY_QUESTS, questById } from './gameplay.js';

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
}

export interface BotMobView { id: string; x: number; z: number; hp: number; state: string; }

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
  self: { id: string; x: number; z: number; hp: number; maxHp: number; level: number; dead: boolean };
  mobs: BotMobView[];
  npcs: Array<{ id: string; x: number; z: number }>;
  quests: BotQuestView[];
  items: Record<string, number>;
  safeRadius: number;
  boss?: BotBossView | null;
  gold?: number;
  shops?: BotShopView[];
}

export type BotAbility = 'basic' | 'skill' | 'dodge';

export interface BotAction {
  move: { dx: number; dz: number };
  attack?: BotAbility;
  /** PNJ à qui parler (ouvre le dialogue côté serveur : stats/report). */
  talk?: string;
  accept?: string;
  turnIn?: string;
  buy?: { item: string; npc: string };
  usePotion?: boolean;
  /** Message de chat occasionnel (déjà filtré par le serveur). */
  chat?: string;
}

export interface BotMemory {
  targetId: string | null;
  npcGoal: string | null;
  nextAttackAt: number;
  nextSkillAt: number;
  nextDodgeAt?: number;
  nextShopAt?: number;
  nextDecisionAt: number;
  nextChatAt: number;
  lastX: number;
  lastZ: number;
  distance: number;
}

export function createBotMemory(): BotMemory {
  return {
    targetId: null, npcGoal: null, nextAttackAt: 0, nextSkillAt: 0, nextDodgeAt: 0, nextShopAt: 0,
    nextDecisionAt: 0, nextChatAt: 0, lastX: NaN, lastZ: NaN, distance: 0,
  };
}

const ATTACK_RANGE = 2.5; // < portée serveur (2.8 + rayon du mob)
const BOSS_ATTACK_RANGE = 3.2;
const TALK_RANGE = 3.4;   // < NPC_TALK_RANGE (4)
const FLEE_HP_RATIO = 0.35;
const DODGE_HP_RATIO = 0.72;
const POTION_RESTOCK_THRESHOLD = 3;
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

function knownQuestById(id: string) {
  return questById(id) ?? DAILY_QUESTS.find((q) => q.id === id);
}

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
    } else if (Math.abs(p.x) > worldRadius + 1 || Math.abs(p.z) > worldRadius + 1) {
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
      const def = knownQuestById(q.id);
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
    } else if (Math.abs(m.x) > worldRadius + 1 || Math.abs(m.z) > worldRadius + 1) {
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
    } else if (Math.abs(boss.x) > worldRadius + 1 || Math.abs(boss.z) > worldRadius + 1) {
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
    totalPotions += b.items?.['potion-soin'] ?? 0;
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
  if (topHoardedItem && topHoardedItem.maxStack >= 50) {
    signals.push({
      code: 'economy_item_hoarding',
      severity: 'info',
      category: 'economy',
      summary: `Accumulation élevée d'objet (${topHoardedItem.id} jusqu'à ×${topHoardedItem.maxStack}, total ${topHoardedItem.total})`,
      evidence: `item=${topHoardedItem.id}, maxStack=${topHoardedItem.maxStack}, totalGold=${totalGold}`,
      suggestedFiles: ['server/src/gameplay.ts', 'server/cloudflare/src/gameplay.ts'],
    });
  }
  if (uptimeMs >= 180_000 && kills >= 50 && deaths === 0) {
    signals.push({
      code: 'combat_zero_deaths',
      severity: 'info',
      category: 'combat',
      summary: `${kills} kills sans aucune mort de bot (${Math.round(uptimeMs / 60_000)} min)`,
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

/**
 * Une décision de bot. Ordre des priorités (comme un joueur raisonnable) :
 * survie (potion / esquive / repli) > quête à rendre > quête à accepter >
 * réapprovisionnement boutique > chasse / boss.
 * `rng` est injecté pour rester déterministe en test.
 */
export function botTick(
  view: BotWorldView,
  memory: BotMemory,
  now: number,
  rng: () => number,
): { action: BotAction; memory: BotMemory } {
  const mem: BotMemory = {
    ...memory,
    nextDodgeAt: memory.nextDodgeAt ?? 0,
    nextShopAt: memory.nextShopAt ?? 0,
  };
  const self = view.self;
  const action: BotAction = { move: { dx: 0, dz: 0 } };

  // Distance parcourue (stats de session).
  if (Number.isFinite(mem.lastX)) mem.distance += Math.hypot(self.x - mem.lastX, self.z - mem.lastZ);
  mem.lastX = self.x;
  mem.lastZ = self.z;

  if (self.dead) {
    mem.targetId = null;
    mem.npcGoal = null;
    return { action, memory: mem };
  }

  // 1) Survie : potion si blessé, sinon esquive + fuite vers le village.
  const hpRatio = self.maxHp > 0 ? self.hp / self.maxHp : 1;
  if (hpRatio < FLEE_HP_RATIO) {
    if ((view.items['potion-soin'] ?? 0) > 0) {
      action.usePotion = true;
    } else {
      action.move = toward(self.x, self.z, 0, 0);
      if (now >= (mem.nextDodgeAt ?? 0)) {
        action.attack = 'dodge';
        mem.nextDodgeAt = now + 9000;
      }
      mem.targetId = null;
      return { action, memory: mem };
    }
  }

  // 2) Quête à rendre (objectifs remplis).
  const ready = view.quests.find((q) => q.accepted && q.ready && !q.completed);
  if (ready) {
    const npc = view.npcs.find((n) => n.id === ready.turnIn);
    if (npc) {
      mem.npcGoal = npc.id;
      const d = Math.hypot(npc.x - self.x, npc.z - self.z);
      if (d > TALK_RANGE) { action.move = toward(self.x, self.z, npc.x, npc.z); return { action, memory: mem }; }
      action.talk = npc.id;
      action.turnIn = ready.id;
      return { action, memory: mem };
    }
  }

  // 3) Quête disponible à accepter (la plus proche d'abord).
  const offers = view.quests.filter((q) => !q.accepted && !q.completed && q.available);
  if (offers.length > 0) {
    let bestNpc: { id: string; x: number; z: number } | null = null;
    let bestQuest: BotQuestView | null = null;
    let bestD = Infinity;
    for (const q of offers) {
      const npc = view.npcs.find((n) => n.id === q.giver);
      if (!npc) continue;
      const d = Math.hypot(npc.x - self.x, npc.z - self.z);
      if (d < bestD) { bestD = d; bestNpc = npc; bestQuest = q; }
    }
    if (bestNpc && bestQuest) {
      mem.npcGoal = bestNpc.id;
      if (bestD > TALK_RANGE) { action.move = toward(self.x, self.z, bestNpc.x, bestNpc.z); return { action, memory: mem }; }
      action.talk = bestNpc.id;
      action.accept = bestQuest.id;
      return { action, memory: mem };
    }
  }

  // 4) Réapprovisionnement boutique : achète une potion si stock faible et or suffisant.
  if (
    view.shops && view.shops.length > 0
    && (view.items['potion-soin'] ?? 0) < POTION_RESTOCK_THRESHOLD
    && now >= (mem.nextShopAt ?? 0)
  ) {
    const shop = view.shops.find((s) => s.items.some((e) => e.item === 'potion-soin' && (view.gold ?? 0) >= e.price));
    const merchant = shop ? view.npcs.find((n) => n.id === shop.npc) : undefined;
    if (shop && merchant) {
      mem.npcGoal = merchant.id;
      const d = Math.hypot(merchant.x - self.x, merchant.z - self.z);
      if (d > TALK_RANGE) { action.move = toward(self.x, self.z, merchant.x, merchant.z); return { action, memory: mem }; }
      action.talk = merchant.id;
      action.buy = { item: 'potion-soin', npc: merchant.id };
      mem.nextShopAt = now + 30_000;
      return { action, memory: mem };
    }
  }
  mem.npcGoal = null;

  // 5) Boss actif : objectif prioritaire des bots niveau >= 2 en bonne santé.
  // Avant, le boss n'était visé que sans aucun mob en vue — or nearestMob n'a pas
  // de limite de distance et des mobs vivent toujours quelque part dans le monde :
  // la branche boss était inatteignable et bossEngaged restait éternellement faux.
  const activeBoss = view.boss && view.boss.hp > 0 ? view.boss : null;
  // Seuil à 40 % (fuite à 35 %) : sous les frappes du boss, l'équilibre PV d'un
  // bot qui encaisse plafonne vers 37-45 % — un seuil à 50 % ne serait jamais
  // franchi au moment d'engager, et bossEngaged resterait faux pour toujours.
  const bossPreferred = activeBoss !== null && self.level >= 2 && hpRatio >= 0.4;
  let target = mem.targetId ? view.mobs.find((m) => m.id === mem.targetId && m.state !== 'dead' && m.hp > 0) ?? null : null;
  if (!target) target = nearestMob(self, view.mobs);
  // Cible collante abandonnée si un mob est nettement plus proche : sinon un bot
  // téléporté/réapparu repart vers sa cible d'origine à travers tout le monde
  // (ou presse une frontière verrouillée) au lieu de chasser sur place.
  if (target && !bossPreferred) {
    const nearest = nearestMob(self, view.mobs);
    if (nearest && nearest.id !== target.id) {
      const dTarget = Math.hypot(target.x - self.x, target.z - self.z);
      const dNearest = Math.hypot(nearest.x - self.x, nearest.z - self.z);
      if (dTarget > dNearest + 15) target = nearest;
    }
  }
  mem.targetId = bossPreferred ? null : (target?.id ?? null);

  if (bossPreferred && activeBoss) {
    const db = Math.hypot(activeBoss.x - self.x, activeBoss.z - self.z);
    if ((activeBoss.windupIn ?? 0) > 0 && (activeBoss.windupIn ?? 0) < 900 && db < 5 && now >= (mem.nextDodgeAt ?? 0)) {
      action.attack = 'dodge';
      action.move = toward(activeBoss.x, activeBoss.z, self.x, self.z);
      mem.nextDodgeAt = now + 9000;
      return { action, memory: mem };
    }
    if (db > BOSS_ATTACK_RANGE) {
      action.move = toward(self.x, self.z, activeBoss.x, activeBoss.z);
      return { action, memory: mem };
    }
    if (now >= mem.nextSkillAt) {
      action.attack = 'skill';
      mem.nextSkillAt = now + 4500;
      mem.nextAttackAt = now + 500;
    } else if (now >= mem.nextAttackAt) {
      action.attack = 'basic';
      mem.nextAttackAt = now + 520;
    }
    return { action, memory: mem };
  }

  if (!target) {
    // Pas de mob visible : on se dirige vers la zone d'apparition (anneau autour du village).
    const angle = rng() * Math.PI * 2;
    const r = view.safeRadius + 6;
    action.move = toward(self.x, self.z, Math.cos(angle) * r, Math.sin(angle) * r);
    return { action, memory: mem };
  }

  const d = Math.hypot(target.x - self.x, target.z - self.z);
  if (d > ATTACK_RANGE) {
    action.move = toward(self.x, self.z, target.x, target.z);
    return { action, memory: mem };
  }

  // À portée : esquive occasionnelle sous pression, compétence si prête, sinon attaque de base.
  if (hpRatio < DODGE_HP_RATIO && now >= (mem.nextDodgeAt ?? 0)) {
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
  return { action, memory: mem };
}
