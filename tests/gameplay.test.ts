import { describe, it, expect } from 'vitest';
import * as node from '../server/src/gameplay';
import * as cf from '../server/cloudflare/src/gameplay';
import * as mobs from '../server/src/mobs';
import { maxHpForLevel as nodeMaxHp } from '../server/src/combat';
import { maxHpForLevel as cfMaxHp } from '../server/cloudflare/src/combat';
import { pointInPolygon } from '../server/src/zones';
import { WORLD_RADIUS } from '../server/src/movement';

// Contenu RPG + règles de quêtes : Node et Cloudflare DOIVENT être identiques
// (le serveur est autoritaire ; le client ne reçoit que le catalogue).

describe('contenu RPG (village, objets, PNJ, quêtes)', () => {
  it('ids uniques et références valides', () => {
    expect(new Set(node.QUESTS.map((q) => q.id)).size).toBe(node.QUESTS.length);
    expect(new Set(node.NPCS.map((n) => n.id)).size).toBe(node.NPCS.length);
    expect(new Set(Object.keys(node.ITEMS)).size).toBe(Object.keys(node.ITEMS).length);
    for (const q of node.QUESTS) {
      expect(node.npcById(q.giver), `donneur de ${q.id}`).toBeDefined();
      expect(node.npcById(q.turnIn), `rendeur de ${q.id}`).toBeDefined();
      expect(q.objectives.length).toBeGreaterThan(0);
      for (const o of q.objectives) {
        if (o.kind === 'kill') expect(mobs.MOB_TYPES[o.target], `cible ${o.target}`).toBeDefined();
        else expect(node.itemById(o.target), `objet ${o.target}`).toBeDefined();
      }
      for (const it of [...(q.startItems ?? []), ...(q.rewards.items ?? [])]) expect(node.itemById(it.id)).toBeDefined();
      for (const req of q.requires ?? []) expect(node.questById(req)).toBeDefined();
    }
  });

  it('PNJ du village dans le rayon sûr ; avant-postes dans leur zone', () => {
    for (const n of node.NPCS.filter((x) => !x.zone)) {
      const d = Math.hypot(n.x - node.VILLAGE_CENTER.x, n.z - node.VILLAGE_CENTER.z);
      expect(d, n.id).toBeLessThan(node.VILLAGE_SAFE_RADIUS - 2);
    }
    for (const n of node.NPCS.filter((x) => x.zone)) {
      const z = node.zoneById(n.zone!)!;
      expect(pointInPolygon(n.x, n.z, z.poly), n.id).toBe(true);
    }
  });

  it('zones : contours valides, niveaux cohérents, mobs et quêtes dans la fourchette', () => {
    for (const z of node.ZONES) {
      expect(z.levelMin, z.id).toBeLessThanOrEqual(z.levelMax);
      expect(z.poly.length, z.id).toBeGreaterThanOrEqual(3);
      expect(z.spawns.length, z.id).toBeGreaterThan(0);
      for (const [x, zz] of z.poly) {
        expect(Math.abs(x), z.id).toBeLessThanOrEqual(WORLD_RADIUS);
        expect(Math.abs(zz), z.id).toBeLessThanOrEqual(WORLD_RADIUS);
        expect(Math.hypot(x, zz), z.id).toBeGreaterThan(node.VILLAGE_SAFE_RADIUS);
      }
      for (const s of z.spawns) {
        const t = mobs.MOB_TYPES[s.type];
        expect(t, s.type).toBeDefined();
        expect(s.count, s.type).toBeGreaterThan(0);
        expect(t.level, s.type).toBeGreaterThanOrEqual(z.levelMin);
        expect(t.level, s.type).toBeLessThanOrEqual(z.levelMax);
      }
      if (z.from) {
        const parent = node.zoneById(z.from);
        expect(parent, z.id).toBeDefined();
        expect(parent!.levelMax, z.id).toBeLessThanOrEqual(z.levelMax);
      }
    }
    for (const q of node.QUESTS.filter((x) => x.zone)) {
      const z = node.zoneById(q.zone!);
      expect(z, `zone de ${q.id}`).toBeDefined();
      expect(q.minLevel ?? 1, q.id).toBeGreaterThanOrEqual(z!.levelMin);
      expect(q.minLevel ?? 1, q.id).toBeLessThanOrEqual(z!.levelMax);
      for (const o of q.objectives) {
        if (o.kind === 'kill') expect(z!.spawns.some((s) => s.type === o.target), `${q.id} -> ${o.target}`).toBe(true);
        if (o.kind === 'collect') {
          const drop = Object.values(mobs.MOB_TYPES).some((t) => z!.spawns.some((s) => s.type === t.type)
            && t.drops.some((d) => d.item === o.target));
          expect(drop, `${q.id} -> ${o.target} (butin de zone)`).toBe(true);
        }
      }
    }
  });

  it('chaque zone a des mobs, un avant-poste et au moins une quête dédiée', () => {
    for (const z of node.ZONES) {
      expect(node.NPCS.some((n) => n.zone === z.id), z.id).toBe(true);
      expect(node.QUESTS.some((q) => q.zone === z.id), z.id).toBe(true);
      expect(z.spawns.every((s) => mobs.MOB_TYPES[s.type] !== undefined), z.id).toBe(true);
    }
  });

  it('Node / Cloudflare : contenu strictement identique', () => {
    expect(cf.QUESTS).toEqual(node.QUESTS);
    expect(cf.NPCS).toEqual(node.NPCS);
    expect(cf.ITEMS).toEqual(node.ITEMS);
    expect(cf.SHOPS).toEqual(node.SHOPS);
    expect(cf.VILLAGE_CENTER).toEqual(node.VILLAGE_CENTER);
    expect(cf.VILLAGE_SAFE_RADIUS).toBe(node.VILLAGE_SAFE_RADIUS);
    expect(cf.MAX_ACTIVE_QUESTS).toBe(node.MAX_ACTIVE_QUESTS);
    expect(cf.POTION_HEAL).toBe(node.POTION_HEAL);
    expect(cf.ZONES).toEqual(node.ZONES);
  });
});

describe('inventaire', () => {
  it('ajout, retrait, comptage borné', () => {
    let items: Record<string, number> = {};
    items = node.addItem(items, 'potion-soin', 2);
    items = node.addItem(items, 'potion-soin', 1);
    expect(node.countItem(items, 'potion-soin')).toBe(3);
    items = node.removeItem(items, 'potion-soin', 2);
    expect(node.countItem(items, 'potion-soin')).toBe(1);
    items = node.removeItem(items, 'potion-soin', 99);
    expect(node.countItem(items, 'potion-soin')).toBe(0);
    expect(items['potion-soin']).toBeUndefined();
    expect(node.countItem(items, 'inconnu')).toBe(0);
  });
});

describe('cycle des quêtes', () => {
  const fedex = node.questById('q-bienvenue')!;
  const hunt = node.questById('q-sangliers')!;

  it('acceptation : objets de départ + état', () => {
    const r = node.acceptQuest([], fedex, {}, 1000);
    expect(r.quests).toHaveLength(1);
    expect(r.quests[0]).toMatchObject({ id: fedex.id, progress: [0] });
    expect(node.countItem(r.items, 'lettre-du-maire')).toBe(1);
  });

  it('canAcceptQuest : doublon, journal plein, niveau, prérequis', () => {
    const r = node.acceptQuest([], fedex, {}, 1);
    expect(node.canAcceptQuest(fedex, r.quests, 1).ok).toBe(false); // déjà en cours
    const many = Array.from({ length: node.MAX_ACTIVE_QUESTS }, (_, i) => ({ id: `x${i}`, progress: [], acceptedAt: 0 }));
    expect(node.canAcceptQuest(fedex, many, 1).ok).toBe(false); // journal plein
    const gated = { ...fedex, id: 'gated', minLevel: 5, requires: ['q-inconnue'] };
    expect(node.canAcceptQuest(gated, [], 1).ok).toBe(false);
    expect(node.canAcceptQuest(gated, [], 5).ok).toBe(false); // prérequis manquant
    expect(node.canAcceptQuest(gated, [{ ...r.quests[0], id: 'q-inconnue', completedAt: 1 }], 5).ok).toBe(true);
  });

  it('kill : progression seulement sur les quêtes actives concernées', () => {
    let r = node.acceptQuest([], hunt, {}, 1);
    r.quests = node.recordKill(r.quests, 'sanglier').quests;
    r.quests = node.recordKill(r.quests, 'sanglier').quests;
    expect(r.quests[0].progress[0]).toBe(2);
    const other = node.recordKill(r.quests, 'loup');
    expect(other.quests[0].progress[0]).toBe(2); // autre mob : rien
    const done = { ...r.quests[0], completedAt: 1 };
    expect(node.recordKill([done], 'sanglier').quests[0].progress[0]).toBe(2); // terminée : figée
  });

  it('collect : progression dérivée de l\'inventaire, plafonnée', () => {
    const def = node.questById('q-defenses')!;
    const st = { id: def.id, progress: [0], acceptedAt: 1 };
    expect(node.objectiveProgress(def, st, { 'defense-sanglier': 2 })[0]).toBe(2);
    expect(node.objectiveProgress(def, st, { 'defense-sanglier': 99 })[0]).toBe(def.objectives[0].count);
    expect(node.questReady(def, st, { 'defense-sanglier': def.objectives[0].count })).toBe(true);
    expect(node.questReady(def, st, { 'defense-sanglier': 1 })).toBe(false);
  });

  it('rendu : consomme les objets et marque terminée', () => {
    const r = node.acceptQuest([], fedex, {}, 10);
    expect(node.questReady(fedex, r.quests[0], r.items)).toBe(true);
    const turned = node.turnInQuest(r.quests, fedex, r.items, 20);
    expect(turned.quests[0].completedAt).toBe(20);
    expect(node.countItem(turned.items, 'lettre-du-maire')).toBe(0);
    expect(node.questReady(fedex, turned.quests[0], turned.items)).toBe(false); // déjà terminée
  });

  it('récompenses : XP, or, objets et montée de niveau', () => {
    const r = node.applyQuestRewards(fedex, 1, 0, 0, {});
    expect(r.xp).toBe(fedex.rewards.xp);
    expect(r.gold).toBe(fedex.rewards.gold);
    const big = node.applyQuestRewards({ ...fedex, rewards: { xp: 500, gold: 3, items: [{ id: 'potion-soin', count: 1 }] } }, 1, 0, 0, {});
    expect(big.level).toBeGreaterThan(1);
    expect(big.leveledUp).toBe(true);
    expect(node.countItem(big.items, 'potion-soin')).toBe(1);
  });

  it('offres et rendus par PNJ', () => {
    expect(node.questOffers('npc-maire', [], 1).map((q) => q.id)).toContain('q-bienvenue');
    const r = node.acceptQuest([], fedex, {}, 1);
    expect(node.questTurnIns('npc-marchande', r.quests, r.items).map((q) => q.id)).toEqual(['q-bienvenue']);
    expect(node.questTurnIns('npc-maire', r.quests, r.items)).toEqual([]);
    expect(node.questsInProgressAt('npc-marchande', r.quests).map((q) => q.id)).toEqual(['q-bienvenue']);
  });
});

describe('boutique & potions', () => {
  it('achat : or, objet, refus si pauvre ou objet inconnu', () => {
    const ok = node.buyItem('npc-marchande', 'potion-soin', 20, {});
    expect(ok.ok).toBe(true);
    expect(ok.gold).toBe(8);
    expect(node.countItem(ok.items, 'potion-soin')).toBe(1);
    const poor = node.buyItem('npc-marchande', 'potion-soin', 1, {});
    expect(poor.ok).toBe(false);
    expect(poor.gold).toBe(1);
    expect(node.buyItem('npc-marchande', 'inconnu', 99, {}).ok).toBe(false);
    expect(node.buyItem('npc-maire', 'potion-soin', 99, {}).ok).toBe(false);
  });

  it('potion : soigne, plafonne aux PV max, consomme une potion', () => {
    const items = { 'potion-soin': 2 };
    const r = node.usePotion(30, 100, items);
    expect(r.ok).toBe(true);
    expect(r.hp).toBe(30 + node.POTION_HEAL);
    expect(node.countItem(r.items, 'potion-soin')).toBe(1);
    expect(node.usePotion(95, 100, items).hp).toBe(100); // plafonné
    expect(node.usePotion(100, 100, items).ok).toBe(false); // déjà plein
    expect(node.usePotion(10, 100, {}).ok).toBe(false); // aucune potion
  });

  it('PV max : progresse avec le niveau', () => {
    expect(nodeMaxHp(1)).toBe(100);
    expect(nodeMaxHp(2)).toBeGreaterThan(nodeMaxHp(1));
    expect(nodeMaxHp(0)).toBe(nodeMaxHp(1)); // borné
    expect(cfMaxHp(7)).toBe(nodeMaxHp(7));
  });

  it('Node / Cloudflare : mêmes résultats sur les opérations de quête', () => {
    for (const lib of [node, cf]) {
      const r = lib.acceptQuest([], lib.questById('q-bienvenue')!, {}, 5);
      expect(r.quests[0].id).toBe('q-bienvenue');
      expect(lib.countItem(r.items, 'lettre-du-maire')).toBe(1);
    }
    const a = node.turnInQuest(node.acceptQuest([], node.questById('q-bienvenue')!, {}, 1).quests, node.questById('q-bienvenue')!, { 'lettre-du-maire': 1 }, 2);
    const b = cf.turnInQuest(cf.acceptQuest([], cf.questById('q-bienvenue')!, {}, 1).quests, cf.questById('q-bienvenue')!, { 'lettre-du-maire': 1 }, 2);
    expect(b.quests).toEqual(a.quests);
    expect(b.items).toEqual(a.items);
  });
});
