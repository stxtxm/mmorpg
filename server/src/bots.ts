// Bots « habitants » du monde : IA pure et testable, jouée PAR LE SERVEUR (pas de
// navigateur, pas de workflow GitHub requis). Ils apparaissent comme des joueurs
// normaux, chassent les mobs, font les quêtes du village et parlent de temps en temps.
// Persistance : côté Cloudflare DO, l'état des bots est stocké avec la room ; côté Node,
// il vit tant que le serveur tourne.
// IMPORTANT : server/cloudflare/src/bots.ts doit rester IDENTIQUE (test de parité).

import { questById } from './gameplay.js';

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

export interface BotWorldView {
  self: { id: string; x: number; z: number; hp: number; maxHp: number; level: number; dead: boolean };
  mobs: BotMobView[];
  npcs: Array<{ id: string; x: number; z: number }>;
  quests: BotQuestView[];
  items: Record<string, number>;
  safeRadius: number;
}

export type BotAbility = 'basic' | 'skill';

export interface BotAction {
  move: { dx: number; dz: number };
  attack?: BotAbility;
  /** PNJ à qui parler (ouvre le dialogue côté serveur : stats/report). */
  talk?: string;
  accept?: string;
  turnIn?: string;
  usePotion?: boolean;
  /** Message de chat occasionnel (déjà filtré par le serveur). */
  chat?: string;
}

export interface BotMemory {
  targetId: string | null;
  npcGoal: string | null;
  nextAttackAt: number;
  nextSkillAt: number;
  nextDecisionAt: number;
  nextChatAt: number;
  lastX: number;
  lastZ: number;
  distance: number;
}

export function createBotMemory(): BotMemory {
  return {
    targetId: null, npcGoal: null, nextAttackAt: 0, nextSkillAt: 0, nextDecisionAt: 0, nextChatAt: 0,
    lastX: NaN, lastZ: NaN, distance: 0,
  };
}

const ATTACK_RANGE = 2.5; // < portée serveur (2.8 + rayon du mob)
const TALK_RANGE = 3.4;   // < NPC_TALK_RANGE (4)
const FLEE_HP_RATIO = 0.35;
const CHAT_LINES = [
  'Quelqu’un a vu la harde de sangliers à l’est ?',
  'Je monte en niveau, encore un peu et je pourrai aider le forgeron.',
  'Le village est sûr, les sangliers ne rentrent jamais dans l’enceinte.',
  'Il reste des défenses sur les sangliers abattus ?',
  'Les quêtes du chasseur paient bien, pour un début.',
];

export function botChatLine(rng: () => number): string {
  return CHAT_LINES[Math.floor(rng() * CHAT_LINES.length) % CHAT_LINES.length];
}

// --- Audit du monde (les bots jouent le rôle de QA vivant) -----------------
export interface AuditPlayer {
  id: string; name: string; x: number; z: number; hp: number; maxHp: number; level: number;
  dead?: boolean; respawnIn?: number;
  quests?: Array<{ id: string; progress: number[]; completedAt?: number }>;
}
export interface AuditMob { id: string; type: string; x: number; z: number; hp: number; maxHp: number; state: string; }
export interface AuditFinding { type: string; detail: string; }

function finiteNum(v: unknown): boolean { return typeof v === 'number' && Number.isFinite(v); }

/**
 * Invariants du monde observés par les bots : positions finies et bornées, PV valides,
 * états mort/vivant cohérents, quêtes connues et progression dans les bornes, mobs
 * jamais dans la zone sûre du village. Retourne une liste vide si tout va bien.
 * Déterministe et pur -> testé par vitest.
 */
export function auditWorld(
  players: readonly AuditPlayer[],
  mobs: readonly AuditMob[],
  worldRadius: number,
  safeRadius: number,
): AuditFinding[] {
  const out: AuditFinding[] = [];
  for (const p of players) {
    if (!finiteNum(p.x) || !finiteNum(p.z)) out.push({ type: 'player_pos_nan', detail: `${p.id} (${p.name}) position non finie` });
    else if (Math.abs(p.x) > worldRadius + 1 || Math.abs(p.z) > worldRadius + 1) out.push({ type: 'player_out_of_bounds', detail: `${p.id} (${p.x.toFixed(1)}, ${p.z.toFixed(1)})` });
    if (!finiteNum(p.hp) || !finiteNum(p.maxHp) || p.maxHp <= 0) out.push({ type: 'player_hp_invalid', detail: `${p.id} hp=${p.hp} maxHp=${p.maxHp}` });
    else if (p.hp < 0 || p.hp > p.maxHp) out.push({ type: 'player_hp_out_of_range', detail: `${p.id} ${p.hp}/${p.maxHp}` });
    if (p.dead === true && p.hp !== 0) out.push({ type: 'dead_with_hp', detail: `${p.id} mort avec ${p.hp} PV` });
    if (p.dead === false && (p.respawnIn ?? 0) > 0) out.push({ type: 'alive_with_respawn', detail: `${p.id} vivant avec respawnIn=${p.respawnIn}` });
    if (!finiteNum(p.level) || p.level < 1) out.push({ type: 'player_level_invalid', detail: `${p.id} niveau ${p.level}` });
    for (const q of p.quests ?? []) {
      const def = questById(q.id);
      if (!def) { out.push({ type: 'quest_unknown', detail: `${p.id} quête ${q.id}` }); continue; }
      if (q.completedAt !== undefined) continue;
      q.progress.forEach((v, i) => {
        const o = def.objectives[i];
        if (!o) out.push({ type: 'quest_progress_extra', detail: `${q.id}[${i}] sans objectif` });
        else if (!finiteNum(v) || v < 0 || v > o.count) out.push({ type: 'quest_progress_invalid', detail: `${q.id}[${i}]=${v}/${o.count}` });
      });
    }
    if (out.length >= 40) break;
  }
  for (const m of mobs) {
    if (!finiteNum(m.x) || !finiteNum(m.z)) out.push({ type: 'mob_pos_nan', detail: `${m.id} position non finie` });
    else if (Math.abs(m.x) > worldRadius + 1 || Math.abs(m.z) > worldRadius + 1) out.push({ type: 'mob_out_of_bounds', detail: `${m.id} (${m.x.toFixed(1)}, ${m.z.toFixed(1)})` });
    else if (m.state !== 'dead' && Math.hypot(m.x, m.z) < safeRadius - 0.5) out.push({ type: 'mob_in_village', detail: `${m.id} à ${Math.hypot(m.x, m.z).toFixed(1)} u du centre` });
    if (!finiteNum(m.hp) || m.hp < 0 || m.hp > m.maxHp) out.push({ type: 'mob_hp_invalid', detail: `${m.id} ${m.hp}/${m.maxHp}` });
    if (m.state === 'dead' && m.hp !== 0) out.push({ type: 'dead_mob_with_hp', detail: `${m.id} ${m.hp} PV` });
    if (out.length >= 80) break;
  }
  return out;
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
 * survie (potion) > quête à rendre > quête à accepter > chasse.
 * `rng` est injecté pour rester déterministe en test.
 */
export function botTick(
  view: BotWorldView,
  memory: BotMemory,
  now: number,
  rng: () => number,
): { action: BotAction; memory: BotMemory } {
  const mem: BotMemory = { ...memory };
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

  // 1) Survie : potion si blessé, fuite vers le village si aucun soin.
  const hpRatio = self.maxHp > 0 ? self.hp / self.maxHp : 1;
  if (hpRatio < FLEE_HP_RATIO) {
    if ((view.items['potion-soin'] ?? 0) > 0) action.usePotion = true;
    else {
      const dir = toward(self.x, self.z, 0, 0);
      action.move = dir;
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
  mem.npcGoal = null;

  // 4) Chasse : le mob le plus proche, ou errance dans la zone des mobs.
  let target = mem.targetId ? view.mobs.find((m) => m.id === mem.targetId && m.state !== 'dead' && m.hp > 0) ?? null : null;
  if (!target) target = nearestMob(self, view.mobs);
  mem.targetId = target?.id ?? null;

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

  // À portée : compétence si prête (le serveur vérifie de toute façon), sinon attaque de base.
  if (now >= mem.nextSkillAt) {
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
