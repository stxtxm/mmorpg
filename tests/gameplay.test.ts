import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as node from '../server/src/gameplay';
import * as cf from '../server/cloudflare/src/gameplay';
import * as mobs from '../server/src/mobs';
import { ARMOR_HP, WEAPON_BONUS, awardXp, deathFee, groupXpBonus, killShares, maxHpForLevel as nodeMaxHp, minShare, rollHit, xpToNext } from '../server/src/combat';
import * as cfCombat from '../server/cloudflare/src/combat';
import { pointInPolygon } from '../server/src/zones';
import { HAMLETS, POIS, WORLD_RADIUS } from '../server/src/geography';

// Contenu RPG + règles de quêtes : Node et Cloudflare DOIVENT être identiques
// (le serveur est autoritaire ; le client ne reçoit que le catalogue).

/** Échelle des récompenses de quête (docs/GAMEPLAY.md) : 100 × niveau², indépendante de la courbe d'XP. */
const questScale = (level: number): number => 100 * level * level;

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
        else if (o.kind === 'visit') expect(POIS.some((p) => p.id === o.target), `lieu ${o.target}`).toBe(true);
        else expect(node.itemById(o.target), `objet ${o.target}`).toBeDefined();
      }
      for (const it of [...(q.startItems ?? []), ...(q.rewards.items ?? [])]) expect(node.itemById(it.id)).toBeDefined();
      for (const req of q.requires ?? []) expect(node.questById(req)).toBeDefined();
    }
  });

  it('PNJ du village dans le rayon sûr ou au hameau ; avant-postes dans leur zone', () => {
    const away = node.NPCS.filter((n) => !n.zone && Math.hypot(n.x - node.VILLAGE_CENTER.x, n.z - node.VILLAGE_CENTER.z) >= node.VILLAGE_SAFE_RADIUS - 2);
    expect(away.map((n) => n.id)).toEqual(['npc-aubergiste', 'npc-meuniere', 'npc-gardien-phare']);
    for (const n of away) expect(HAMLETS.some((h) => Math.hypot(n.x - h.x, n.z - h.z) < 2 * h.r), n.id).toBe(true);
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

  it('géométrie : contours simples, zones disjointes, hors du village, dans le disque où vivent les monstres', () => {
    type P = readonly [number, number];
    const side = (p: P, q: P, r: P): number => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    const cross = (a: P, b: P, c: P, d: P): boolean => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
    for (const z of node.ZONES) {
      const n = z.poly.length;
      for (const [x, zz] of z.poly) expect(Math.hypot(x, zz), `${z.id} : sommet (${x}, ${zz})`).toBeLessThanOrEqual(mobs.MOB_WORLD_RADIUS);
      for (let i = 0; i < n; i++) {
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue; // arêtes voisines
          expect(cross(z.poly[i], z.poly[(i + 1) % n], z.poly[j], z.poly[(j + 1) % n]), `${z.id} : arêtes ${i} et ${j} croisées`).toBe(false);
        }
      }
      // Aucune arête ne coupe celle d'une autre zone, aucun sommet n'est dans une autre zone.
      for (const o of node.ZONES) {
        if (o === z) continue;
        for (const pt of z.poly) expect(pointInPolygon(pt[0], pt[1], o.poly), `${z.id} empiète sur ${o.id}`).toBe(false);
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < o.poly.length; j++) {
            expect(cross(z.poly[i], z.poly[(i + 1) % n], o.poly[j], o.poly[(j + 1) % o.poly.length]), `${z.id} croise ${o.id}`).toBe(false);
          }
        }
      }
    }
    // Balayage au pas de 1 u : jamais deux zones au même point, jamais de zone dans le village.
    let overlaps = 0;
    let inVillage = 0;
    for (let x = -WORLD_RADIUS; x <= WORLD_RADIUS; x++) {
      for (let zz = -WORLD_RADIUS; zz <= WORLD_RADIUS; zz++) {
        const inside = node.ZONES.filter((z) => pointInPolygon(x, zz, z.poly)).length;
        if (inside > 1) overlaps += 1;
        if (inside > 0 && Math.hypot(x, zz) < node.VILLAGE_SAFE_RADIUS) inVillage += 1;
      }
    }
    expect({ overlaps, inVillage }).toEqual({ overlaps: 0, inVillage: 0 });
  });

  it('points cardinaux : +X est à l’ouest et +Z au sud ; aucune description de zone ne contredit la carte', () => {
    for (const z of node.ZONES) {
      const cx = z.poly.reduce((s, p) => s + p[0], 0) / z.poly.length;
      const cz = z.poly.reduce((s, p) => s + p[1], 0) / z.poly.length;
      const words = `${z.name} ${z.description}`.toLowerCase().split(/[^a-zàâéèêîôûç]+/);
      if (words.includes('ouest') || words.includes('couchant')) expect(cx, `${z.id} : ouest`).toBeGreaterThan(0);
      if (words.includes('est') || words.includes('levant')) expect(cx, `${z.id} : est`).toBeLessThan(0);
      if (words.includes('nord')) expect(cz, `${z.id} : nord`).toBeLessThan(0);
      if (words.includes('sud')) expect(cz, `${z.id} : sud`).toBeGreaterThan(0);
    }
    expect(node.zoneById('marais')!.name).toBe('Marais du Couchant');
  });

  it('PNJ espacés d’au moins 3 u ; toute boutique, tout butin désigne un objet connu', () => {
    for (const a of node.NPCS) {
      for (const b of node.NPCS) {
        if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.id} / ${b.id}`).toBeGreaterThanOrEqual(3);
      }
    }
    for (const [npc, list] of Object.entries(node.SHOPS)) {
      expect(node.npcById(npc), npc).toBeDefined();
      for (const e of list) expect(node.ITEMS[e.item], e.item).toBeDefined();
    }
    for (const t of Object.values(mobs.MOB_TYPES)) {
      for (const d of t.drops) expect(node.ITEMS[d.item], `${t.type} lâche ${d.item}`).toBeDefined();
    }
    // Un objet à remettre est fourni à l'acceptation ; un objet à récolter ne l'est jamais.
    for (const q of node.QUESTS) {
      for (const o of q.objectives) {
        const given = (q.startItems ?? []).some((s) => s.id === o.target && s.count >= o.count);
        if (o.kind === 'deliver') expect(given, `${q.id} : ${o.target} à remettre mais non fourni`).toBe(true);
        if (o.kind === 'collect') expect(given, `${q.id} : ${o.target} fourni alors qu’il se récolte`).toBe(false);
      }
    }
  });

  it('chaînes de quêtes : prérequis sans cycle, niveau requis jamais décroissant', () => {
    const depth = (id: string, seen: string[] = []): number => {
      expect(seen, `cycle : ${[...seen, id].join(' → ')}`).not.toContain(id);
      return 1 + Math.max(0, ...(node.questById(id)!.requires ?? []).map((r) => depth(r, [...seen, id])));
    };
    for (const q of node.QUESTS) {
      expect(depth(q.id), q.id).toBeGreaterThan(0);
      for (const r of q.requires ?? []) expect(node.questById(r)!.minLevel ?? 1, `${q.id} après ${r}`).toBeLessThanOrEqual(q.minLevel ?? 1);
    }
  });

  it('quête d’élite Œil-Pâle : Ysolde, niveau 9, récompense ajustée par la simulation, grande potion', () => {
    const q = node.questById('q-oeil-pale')!;
    expect(q).toMatchObject({
      giver: 'npc-ermite', turnIn: 'npc-ermite', zone: 'landes', minLevel: 9, requires: ['q-veillee'],
      objectives: [{ kind: 'kill', target: 'oeil-pale', count: 1, label: 'Vaincre Œil-Pâle' }],
    });
    // Deux pas de −15 % par rapport aux 30 % de questScale(9) : réglage d’équilibrage du niveau 9 (docs/GAMEPLAY.md).
    expect(q.rewards).toEqual({ xp: 1756, gold: 100, items: [{ id: 'potion-majeure', count: 2 }] });
    const step15 = (xp: number): number => Math.round(xp * 0.85);
    expect(q.rewards.xp).toBe(step15(step15(Math.round(0.3 * questScale(9)))));
    expect(q.rewards.xp).toBeLessThan(Math.round(0.3 * questScale(9)));
    // Même palier que le Patriarche (élite de niveau voisin), une seule quête pour cette élite, placée après La veillée.
    expect(q.rewards).toEqual(node.questById('q-patriarche')!.rewards);
    expect(node.QUESTS.filter((x) => x.objectives.some((o) => o.target === 'oeil-pale')).map((x) => x.id)).toEqual(['q-oeil-pale']);
    expect(node.QUESTS.findIndex((x) => x.id === 'q-oeil-pale')).toBeGreaterThan(node.QUESTS.findIndex((x) => x.id === 'q-veillee'));
    expect(cf.questById('q-oeil-pale')).toEqual(q);
    // Acceptable et rendable auprès d'Ysolde seulement, une fois La veillée terminée et au niveau de l'élite.
    const done = [{ id: 'q-veillee', progress: [8, 4], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, done, 8).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 9).ok).toBe(true);
    expect(node.questOffers('npc-ermite', done, 9).map((x) => x.id)).toContain('q-oeil-pale');
    expect(node.questOffers('npc-maire', done, 9).map((x) => x.id)).not.toContain('q-oeil-pale');
    const accepted = node.acceptQuest(done, q, {}, 4);
    const killed = node.recordKill(accepted.quests, 'oeil-pale');
    expect(killed.touched).toEqual(['q-oeil-pale']);
    const state = killed.quests.find((x) => x.id === q.id)!;
    expect(state.progress).toEqual([1]);
    expect(node.questReady(q, state, {})).toBe(true);
    expect(node.questTurnIns('npc-ermite', [state], {}).map((x) => x.id)).toContain('q-oeil-pale');
    expect(node.questTurnIns('npc-maire', [state], {}).map((x) => x.id)).not.toContain('q-oeil-pale');
  });

  it('quête Le baume d’Ysolde : livraison niveau 8 d’Ysolde à Cael après La brume en flacon, 10 % de questScale(8)', () => {
    const q = node.questById('q-baume-guette')!;
    expect(node.ITEMS['baume-d-ysolde']).toMatchObject({ id: 'baume-d-ysolde', name: 'Baume d’Ysolde' });
    expect(node.ITEMS['baume-d-ysolde'].icon.length).toBeGreaterThan(0);
    expect(node.SELL['baume-d-ysolde']).toBeUndefined();
    expect(q).toMatchObject({
      giver: 'npc-ermite', turnIn: 'npc-guetteur', minLevel: 8, requires: ['q-essence'],
      startItems: [{ id: 'baume-d-ysolde', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'baume-d-ysolde', count: 1, label: 'Remettre le baume à Cael' }],
    });
    expect(q.zone).toBeUndefined();
    expect(q.rewards).toEqual({ xp: Math.round(0.1 * questScale(8)), gold: 30, items: [{ id: 'potion-soin', count: 1 }] });
    expect(cf.ITEMS['baume-d-ysolde']).toEqual(node.ITEMS['baume-d-ysolde']);
    expect(cf.questById('q-baume-guette')).toEqual(q);
    // Proposée par Ysolde (et non par Cael) au niveau 8, une fois La brume en flacon terminée.
    const done = [{ id: 'q-essence', progress: [4], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, done, 7).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 8).ok).toBe(true);
    expect(node.canAcceptQuest(q, [], 8).ok).toBe(false);
    expect(node.questOffers('npc-ermite', done, 8).map((x) => x.id)).toContain('q-baume-guette');
    expect(node.questOffers('npc-guetteur', done, 8).map((x) => x.id)).not.toContain('q-baume-guette');
    // Acceptation : le baume entre dans le sac ; remise près de Cael : consommé, récompense accordée.
    const accepted = node.acceptQuest(done, q, {}, 4);
    expect(accepted.items).toEqual({ 'baume-d-ysolde': 1 });
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.objectiveProgress(q, state, accepted.items)).toEqual([1]);
    expect(node.questReady(q, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-guetteur', [state], accepted.items).map((x) => x.id)).toContain('q-baume-guette');
    expect(node.questTurnIns('npc-ermite', [state], accepted.items).map((x) => x.id)).not.toContain('q-baume-guette');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 20);
    expect(turned.items).toEqual({});
    const rewarded = node.applyQuestRewards(q, 8, 0, 0, turned.items);
    expect(rewarded).toMatchObject({ level: 8, xp: 640, gold: 30, items: { 'potion-soin': 1 } });
  });

  it('quête Un sachet pour Mira : livraison niveau 7 d’Ysolde à Mira après La brume en flacon, 10 % de questScale(7)', () => {
    const q = node.questById('q-sachet-ysolde')!;
    expect(node.ITEMS['sachet-d-herbes']).toMatchObject({ id: 'sachet-d-herbes', name: 'Sachet d’herbes' });
    expect(node.ITEMS['sachet-d-herbes'].icon.length).toBeGreaterThan(0);
    expect(node.ITEMS['sachet-d-herbes'].description).toMatch(/Mira/);
    expect(node.POTIONS['sachet-d-herbes']).toBeUndefined();
    expect(node.SELL['sachet-d-herbes']).toBeUndefined();
    for (const entries of Object.values(node.SHOPS)) {
      expect(entries.some((e) => e.item === 'sachet-d-herbes')).toBe(false);
    }
    expect(q).toMatchObject({
      giver: 'npc-ermite', turnIn: 'npc-marchande', minLevel: 7, requires: ['q-essence'],
      startItems: [{ id: 'sachet-d-herbes', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'sachet-d-herbes', count: 1, label: 'Remettre le sachet d’herbes à Mira' }],
      rewards: { xp: Math.round(0.1 * questScale(7)), gold: 30 },
    });
    expect(q.zone).toBeUndefined();
    expect(q.rewards.items).toBeUndefined();
    expect(cf.ITEMS['sachet-d-herbes']).toEqual(node.ITEMS['sachet-d-herbes']);
    expect(cf.questById('q-sachet-ysolde')).toEqual(q);
    // Proposée par Ysolde seule, au niveau 7, une fois La brume en flacon terminée.
    const done = [{ id: 'q-essence', progress: [4], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, [], 7).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 6).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 7).ok).toBe(true);
    expect(node.questOffers('npc-ermite', done, 7).map((x) => x.id)).toContain('q-sachet-ysolde');
    expect(node.questOffers('npc-marchande', done, 7).map((x) => x.id)).not.toContain('q-sachet-ysolde');
    // Acceptation : le sachet entre dans le sac ; remise près de Mira : consommé, récompense accordée.
    const accepted = node.acceptQuest(done, q, {}, 4);
    expect(accepted.items).toEqual({ 'sachet-d-herbes': 1 });
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.objectiveProgress(q, state, accepted.items)).toEqual([1]);
    expect(node.questReady(q, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-marchande', [state], accepted.items).map((x) => x.id)).toContain('q-sachet-ysolde');
    expect(node.questTurnIns('npc-ermite', [state], accepted.items).map((x) => x.id)).not.toContain('q-sachet-ysolde');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 20);
    expect(turned.items).toEqual({});
    const rewarded = node.applyQuestRewards(q, 7, 0, 0, turned.items);
    expect(rewarded).toMatchObject({ level: 7, gold: 30, xp: 490 });
  });

  it('quête Avertissement pour le Marais : livraison niveau 10 de Cael à Maëlle après Le Patriarche, 10 % de questScale(10)', () => {
    const q = node.questById('q-avertissement-cael')!;
    expect(node.ITEMS['avertissement-de-cael']).toMatchObject({ id: 'avertissement-de-cael', name: 'Avertissement de Cael', icon: '📜' });
    expect(node.ITEMS['avertissement-de-cael'].description).toContain('Maëlle');
    expect(node.SELL['avertissement-de-cael']).toBeUndefined();
    expect(q).toMatchObject({
      title: 'Avertissement pour le Marais',
      giver: 'npc-guetteur', turnIn: 'npc-passeuse', minLevel: 10, requires: ['q-patriarche'],
      startItems: [{ id: 'avertissement-de-cael', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'avertissement-de-cael', count: 1, label: 'Remettre l’avertissement à Maëlle' }],
    });
    expect(q.zone).toBeUndefined();
    expect(q.rewards).toEqual({ xp: Math.round(0.1 * questScale(10)), gold: 40 });
    expect(cf.ITEMS['avertissement-de-cael']).toEqual(node.ITEMS['avertissement-de-cael']);
    expect(cf.questById('q-avertissement-cael')).toEqual(q);
    // Proposée par Cael (et non par Maëlle) au niveau 10, une fois Le Patriarche terminé.
    const done = [{ id: 'q-patriarche', progress: [1], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, done, 9).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 10).ok).toBe(true);
    expect(node.canAcceptQuest(q, [], 10).ok).toBe(false);
    expect(node.questOffers('npc-guetteur', done, 10).map((x) => x.id)).toContain('q-avertissement-cael');
    expect(node.questOffers('npc-passeuse', done, 10).map((x) => x.id)).not.toContain('q-avertissement-cael');
    // Acceptation : l'avertissement entre dans le sac ; remise près de Maëlle : consommé, récompense accordée.
    const accepted = node.acceptQuest(done, q, {}, 4);
    expect(accepted.items).toEqual({ 'avertissement-de-cael': 1 });
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.objectiveProgress(q, state, accepted.items)).toEqual([1]);
    expect(node.questReady(q, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-passeuse', [state], accepted.items).map((x) => x.id)).toContain('q-avertissement-cael');
    expect(node.questTurnIns('npc-guetteur', [state], accepted.items).map((x) => x.id)).not.toContain('q-avertissement-cael');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 20);
    expect(turned.items).toEqual({});
    const rewarded = node.applyQuestRewards(q, 10, 0, 0, turned.items);
    expect(rewarded).toMatchObject({ level: 10, xp: 1000, gold: 40, items: {} });
  });

  it('quête Avertissement pour les Crêtes : livraison niveau 13 de Maëlle à Halvard après La Vieille Écaille, 10 % de questScale(13)', () => {
    const q = node.questById('q-avertissement-maelle')!;
    expect(node.ITEMS['avertissement-de-maelle']).toMatchObject({ id: 'avertissement-de-maelle', name: 'Avertissement de Maëlle', icon: '📜' });
    expect(node.ITEMS['avertissement-de-maelle'].description).toContain('Halvard');
    expect(node.SELL['avertissement-de-maelle']).toBeUndefined();
    expect(q).toMatchObject({
      title: 'Avertissement pour les Crêtes',
      giver: 'npc-passeuse', turnIn: 'npc-veilleur', minLevel: 13, requires: ['q-vieille-ecaille'],
      startItems: [{ id: 'avertissement-de-maelle', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'avertissement-de-maelle', count: 1, label: 'Remettre l’avertissement à Halvard' }],
    });
    expect(q.zone).toBeUndefined();
    expect(q.rewards).toEqual({ xp: Math.round(0.1 * questScale(13)), gold: 55 });
    expect(q.rewards.items).toBeUndefined();
    expect(cf.ITEMS['avertissement-de-maelle']).toEqual(node.ITEMS['avertissement-de-maelle']);
    expect(cf.questById('q-avertissement-maelle')).toEqual(q);
    // Proposée par Maëlle (et non par Halvard) au niveau 13, une fois La Vieille Écaille terminée.
    const done = [{ id: 'q-vieille-ecaille', progress: [1], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, done, 12).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 13).ok).toBe(true);
    expect(node.canAcceptQuest(q, [], 13).ok).toBe(false);
    expect(node.questOffers('npc-passeuse', done, 13).map((x) => x.id)).toContain('q-avertissement-maelle');
    expect(node.questOffers('npc-veilleur', done, 13).map((x) => x.id)).not.toContain('q-avertissement-maelle');
    // Chaîne des Crêtes indépendante : la nouvelle quête ne bloque pas Ombres blanches.
    expect(node.canAcceptQuest(node.questById('q-ombres-blanches')!, done, 13).ok).toBe(true);
    // Acceptation : l'avertissement entre dans le sac ; remise près de Halvard : consommé, récompense accordée.
    const accepted = node.acceptQuest(done, q, {}, 4);
    expect(accepted.items).toEqual({ 'avertissement-de-maelle': 1 });
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.objectiveProgress(q, state, accepted.items)).toEqual([1]);
    expect(node.questReady(q, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-veilleur', [state], accepted.items).map((x) => x.id)).toContain('q-avertissement-maelle');
    expect(node.questTurnIns('npc-passeuse', [state], accepted.items).map((x) => x.id)).not.toContain('q-avertissement-maelle');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 20);
    expect(turned.items).toEqual({});
    const rewarded = node.applyQuestRewards(q, 13, 0, 0, turned.items);
    expect(rewarded).toMatchObject({ level: 13, xp: 1690, gold: 55, items: {} });
  });

  it('quête Le repaire des vieux ours : niveau 9, au barème', () => {
    const q = node.questById('q-falaises')!;
    expect(q).toMatchObject({
      giver: 'npc-guetteur', turnIn: 'npc-guetteur', zone: 'falaises', minLevel: 9, requires: ['q-harfangs'],
      objectives: [{ kind: 'kill', target: 'ours-des-falaises', count: 4, label: 'Vaincre des ours des falaises' }],
    });
    expect(q.rewards).toEqual({ xp: 18 * 9 ** 2, gold: 60, items: [{ id: 'potion-soin', count: 2 }] });
    expect(cf.questById('q-falaises')).toEqual(q);
  });

  it('quête La meute des Ombres : quête principale du niveau 4, un pas de +15 % sur le barème', () => {
    const q = node.questById('q-loups')!;
    expect(q).toMatchObject({
      giver: 'npc-garde', turnIn: 'npc-garde', zone: 'bois-sombres', minLevel: 4,
      objectives: [{ kind: 'kill', target: 'loup-gris', count: 6 }],
      rewards: { xp: 335, gold: 20 },
    });
    expect(cf.questById('q-loups')).toEqual(q);
  });

  it('quête mixte Gardiens des falaises : Cael, niveau 9, harfangs et ours, 1 300 XP et 55 or', () => {
    const q = node.questById('q-gardiens')!;
    expect(q).toMatchObject({
      title: 'Gardiens des falaises',
      giver: 'npc-guetteur', turnIn: 'npc-guetteur', zone: 'falaises', minLevel: 9, requires: ['q-harfangs'],
      objectives: [
        { kind: 'kill', target: 'harfang', count: 6, label: 'Vaincre des harfangs' },
        { kind: 'kill', target: 'ours-des-falaises', count: 3, label: 'Vaincre des ours des falaises' },
      ],
      rewards: { xp: 1300, gold: 55, items: [{ id: 'potion-soin', count: 1 }] },
    });
    expect(q.daily).toBeUndefined();
    expect(cf.questById('q-gardiens')).toEqual(q);
    // Une seule fois par personnage, après « Les messagers du vent » et au niveau 9.
    const done = [{ id: 'q-harfangs', progress: [5], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, [], 9).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 8).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 9).ok).toBe(true);
    expect(node.questOffers('npc-guetteur', done, 9).map((x) => x.id)).toContain('q-gardiens');
    expect(node.questOffers('npc-ermite', done, 9).map((x) => x.id)).not.toContain('q-gardiens');
    // Les deux objectifs progressent indépendamment, à chaque tué de leur espèce.
    let quests = node.acceptQuest(done, q, {}, 1).quests;
    quests = node.recordKill(quests, 'harfang').quests;
    quests = node.recordKill(quests, 'ours-des-falaises').quests;
    quests = node.recordKill(quests, 'harfang').quests;
    let state = quests.find((x) => x.id === q.id)!;
    expect(state.progress).toEqual([2, 1]);
    expect(node.questReady(q, state, {})).toBe(false);
    for (let i = 0; i < 4; i++) quests = node.recordKill(quests, 'harfang').quests;
    for (let i = 0; i < 2; i++) quests = node.recordKill(quests, 'ours-des-falaises').quests;
    state = quests.find((x) => x.id === q.id)!;
    expect(state.progress).toEqual([6, 3]);
    expect(node.questReady(q, state, {})).toBe(true);
    expect(node.questTurnIns('npc-guetteur', [state], {}).map((x) => x.id)).toContain('q-gardiens');
    expect(node.turnInQuest(quests, q, {}, 3).quests.find((x) => x.id === q.id)!.completedAt).toBe(3);
    const rewarded = node.applyQuestRewards(q, 9, 0, 0, {});
    expect(rewarded.xp).toBe(awardXp(9, 0, 1300).xp);
    expect(rewarded.gold).toBe(55);
    expect(rewarded.items).toEqual({ 'potion-soin': 1 });
  });

  it('Renfort aux Bois des Ombres : Tomas, niveau 6 après la première meute, 8 loups gris, au barème, hors contrats du jour', () => {
    const q = node.questById('q-renfort')!;
    expect(q).toMatchObject({
      title: 'Renfort aux Bois des Ombres', giver: 'npc-garde', turnIn: 'npc-garde', zone: 'bois-sombres', minLevel: 6,
      objectives: [{ kind: 'kill', target: 'loup-gris', count: 8 }], rewards: { xp: 650, gold: 35 },
    });
    expect(q.daily).toBeUndefined();
    expect(q.requires).toEqual(['q-loups']);
    expect(cf.questById('q-renfort')).toEqual(q);
    expect(node.ALL_DAILY_QUESTS.map((x) => x.id)).not.toContain('q-renfort');
    const wolvesDone = [{ id: 'q-loups', progress: [6], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, wolvesDone, 5).ok).toBe(false);
    expect(node.canAcceptQuest(q, wolvesDone, 6).ok).toBe(true);
    expect(node.questOffers('npc-garde', wolvesDone, 6).map((x) => x.id)).toContain('q-renfort');
    expect(node.questOffers('npc-garde', [], 6).map((x) => x.id)).not.toContain('q-renfort');
    for (let day = 0; day < 10; day++) {
      expect(node.dailyOffers(6, day, ['lisiere', 'bois-sombres'], []).map((x) => x.id)).not.toContain('q-renfort');
    }
    let quests = node.acceptQuest([], q, {}, 1).quests;
    for (let i = 0; i < 8; i++) quests = node.recordKill(quests, 'loup-gris').quests;
    expect(quests[0].progress).toEqual([8]);
    expect(node.questReady(q, quests[0], {})).toBe(true);
    expect(node.questTurnIns('npc-garde', quests, {}).map((x) => x.id)).toContain('q-renfort');
    const turned = node.turnInQuest(quests, q, {}, 2);
    expect(turned.quests[0].completedAt).toBe(2);
    const rewarded = node.applyQuestRewards(q, 6, 0, 0, {});
    expect(rewarded.gold).toBe(35);
    expect(awardXp(6, 0, 650).xp).toBe(rewarded.xp);
  });

  it('quête Tenir la lisière : quête principale du niveau 2, XP ajustée par la simulation (quatre pas de +15 %)', () => {
    const q = node.questById('q-eclaireur')!;
    expect(q).toMatchObject({
      title: 'Tenir la lisière', giver: 'npc-eclaireur', turnIn: 'npc-eclaireur', zone: 'lisiere', minLevel: 2, requires: ['q-sangliers'],
      objectives: [{ kind: 'kill', target: 'sanglier', count: 10 }],
      rewards: { xp: 265, gold: 15, items: [{ id: 'potion-soin', count: 1 }] },
    });
    // Réglage d’équilibrage : niveaux 2 puis 3 trop longs (levels.*.minutes), trois pas de +15 % (150 → 229) puis un quatrième, arrondi au pas de 5.
    expect(q.rewards.xp).toBe(Math.round((229 * 1.15) / 5) * 5);
    expect(cf.questById('q-eclaireur')).toEqual(q);
  });

  it('quête Bienvenue à Clairière-du-Vent : quête principale du niveau 1, XP réduite d’un pas pour l’équilibrage', () => {
    const q = node.questById('q-bienvenue')!;
    expect(q).toMatchObject({
      giver: 'npc-maire', turnIn: 'npc-marchande',
      startItems: [{ id: 'lettre-du-maire', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'lettre-du-maire', count: 1 }],
      rewards: { xp: 15, gold: 8 },
    });
    // Réglage d’équilibrage : niveau 1 trop court (levels.1.minutes = 0.24, fourchette 0.4-0.8),
    // XP de la livraison d’introduction réduite d’un cran (40 → 15) pour allonger le niveau 1 sans faire sortir doneH.
    expect(q.rewards.xp).toBe(15);
    expect(node.applyQuestRewards(q, 1, 0, 0, {}).xp).toBe(15);
    expect(cf.questById('q-bienvenue')).toEqual(q);
  });

  it('quête Piquets pour la lisière : Perrin, niveau 3 après Tenir la lisière, 6 défenses de sanglier', () => {
    const q = node.questById('q-piquets-perrin')!;
    expect(q).toMatchObject({
      title: 'Piquets pour la lisière', giver: 'npc-eclaireur', turnIn: 'npc-eclaireur', zone: 'lisiere',
      minLevel: 3, requires: ['q-eclaireur'],
      objectives: [{ kind: 'collect', target: 'defense-sanglier', count: 6, label: 'Récupérer des défenses de sanglier' }],
      rewards: { xp: 162, gold: 20 },
    });
    expect(q.daily).toBeUndefined();
    expect(q.rewards.xp).toBe(Math.round(0.18 * questScale(3)));
    expect(cf.questById('q-piquets-perrin')).toEqual(q);
    // Proposée par Perrin seulement après Tenir la lisière et au niveau 3.
    const done = [{ id: 'q-eclaireur', progress: [10], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, [], 3).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 2).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 3).ok).toBe(true);
    expect(node.questOffers('npc-eclaireur', done, 3).map((x) => x.id)).toContain('q-piquets-perrin');
    expect(node.questOffers('npc-maire', done, 3).map((x) => x.id)).not.toContain('q-piquets-perrin');
    // La remise exige 6 défenses en sac, les consomme et accorde la récompense.
    const accepted = node.acceptQuest(done, q, {}, 1);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, { 'defense-sanglier': 5 })).toBe(false);
    expect(node.questReady(q, state, { 'defense-sanglier': 6 })).toBe(true);
    expect(node.questTurnIns('npc-eclaireur', accepted.quests, { 'defense-sanglier': 6 }).map((x) => x.id)).toContain('q-piquets-perrin');
    expect(node.questTurnIns('npc-maire', accepted.quests, { 'defense-sanglier': 6 }).map((x) => x.id)).not.toContain('q-piquets-perrin');
    const turned = node.turnInQuest(accepted.quests, q, { 'defense-sanglier': 7 }, 4, 0);
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(4);
    expect(turned.items['defense-sanglier']).toBe(1);
    const rewarded = node.applyQuestRewards(q, 3, 0, 0, turned.items);
    expect(rewarded.gold).toBe(20);
    expect(awardXp(3, 0, 162).xp).toBe(rewarded.xp);
    expect(node.questOffers('npc-eclaireur', turned.quests, 3).map((x) => x.id)).not.toContain('q-piquets-perrin');
    expect(node.canAcceptQuest(q, turned.quests, 3).ok).toBe(false);
  });

  it('quête Le rapport de l’éclaireur : Perrin → Aldric après le Vieux Solitaire', () => {
    const q = node.questById('q-rapport-perrin')!;
    expect(q).toMatchObject({
      title: 'Le rapport de l’éclaireur', giver: 'npc-eclaireur', turnIn: 'npc-maire', minLevel: 3, requires: ['q-solitaire'],
      startItems: [{ id: 'rapport-de-perrin', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'rapport-de-perrin', count: 1 }],
      rewards: { xp: 90, gold: 15 },
    });
    const item = node.itemById('rapport-de-perrin')!;
    expect(item).toMatchObject({ id: 'rapport-de-perrin', name: 'Rapport de Perrin', icon: '🧾' });
    expect(item.description).toContain('Aldric');
    expect(q.rewards.xp).toBe(Math.round(0.1 * questScale(3)));
    expect(cf.questById('q-rapport-perrin')).toEqual(q);
    expect(cf.itemById('rapport-de-perrin')).toEqual(item);
    // Proposée par Perrin seulement une fois Le Vieux Solitaire terminé, au niveau 3.
    expect(node.canAcceptQuest(q, [], 3).ok).toBe(false);
    const done = [{ id: 'q-solitaire', progress: [1], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, done, 2).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 3).ok).toBe(true);
    expect(node.questOffers('npc-eclaireur', done, 3).map((x) => x.id)).toContain('q-rapport-perrin');
    expect(node.questOffers('npc-maire', done, 3).map((x) => x.id)).not.toContain('q-rapport-perrin');
    // L'acceptation remet le rapport ; la remise à Aldric le consomme et accorde la récompense.
    const accepted = node.acceptQuest(done, q, {}, 3);
    expect(accepted.items['rapport-de-perrin']).toBe(1);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-maire', accepted.quests, accepted.items).map((x) => x.id)).toContain('q-rapport-perrin');
    expect(node.questTurnIns('npc-eclaireur', accepted.quests, accepted.items).map((x) => x.id)).not.toContain('q-rapport-perrin');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 4);
    expect(turned.items['rapport-de-perrin']).toBeUndefined();
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(4);
    const rewarded = node.applyQuestRewards(q, 3, 0, 0, turned.items);
    expect(rewarded.gold).toBe(15);
    expect(rewarded.xp).toBe(awardXp(3, 0, 90).xp);
  });

  it('quête Le rapport du garde : Tomas → Aldric après Croc-Noir', () => {
    const q = node.questById('q-rapport-tomas')!;
    expect(q).toMatchObject({
      title: 'Le rapport du garde', giver: 'npc-garde', turnIn: 'npc-maire', minLevel: 6, requires: ['q-alpha'],
      startItems: [{ id: 'rapport-de-tomas', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'rapport-de-tomas', count: 1 }],
      rewards: { xp: 360, gold: 25 },
    });
    const item = node.itemById('rapport-de-tomas')!;
    expect(item).toMatchObject({ id: 'rapport-de-tomas', name: 'Rapport du garde', icon: '🧾' });
    expect(item.description).toContain('Aldric');
    expect(q.rewards.xp).toBe(Math.round(0.1 * questScale(6)));
    expect(cf.questById('q-rapport-tomas')).toEqual(q);
    expect(cf.itemById('rapport-de-tomas')).toEqual(item);
    // Proposée par Tomas seulement une fois Croc-Noir vaincu, au niveau 6.
    expect(node.canAcceptQuest(q, [], 6).ok).toBe(false);
    const done = [{ id: 'q-alpha', progress: [1], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, done, 5).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 6).ok).toBe(true);
    expect(node.questOffers('npc-garde', done, 6).map((x) => x.id)).toContain('q-rapport-tomas');
    expect(node.questOffers('npc-maire', done, 6).map((x) => x.id)).not.toContain('q-rapport-tomas');
    // L'acceptation remet le rapport ; la remise au maire le consomme et accorde la récompense.
    const accepted = node.acceptQuest(done, q, {}, 6);
    expect(accepted.items['rapport-de-tomas']).toBe(1);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-maire', accepted.quests, accepted.items).map((x) => x.id)).toContain('q-rapport-tomas');
    expect(node.questTurnIns('npc-garde', accepted.quests, accepted.items).map((x) => x.id)).not.toContain('q-rapport-tomas');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 4);
    expect(turned.items['rapport-de-tomas']).toBeUndefined();
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(4);
    const rewarded = node.applyQuestRewards(q, 6, 0, 0, turned.items);
    expect(rewarded.gold).toBe(25);
    expect(rewarded.xp).toBe(awardXp(6, 0, 360).xp);
  });

  it('rapports des avant-postes : Ysolde, Cael et Maëlle livrent au maire après leur élite', () => {
    const cases = [
      { quest: 'q-rapport-ysolde', title: 'Le rapport de l’ermite', item: 'rapport-d-ysolde', name: 'Rapport d’Ysolde', giver: 'npc-ermite', elite: 'q-oeil-pale', level: 9, xp: 880, gold: 40 },
      { quest: 'q-rapport-cael', title: 'Le rapport de la guetteuse', item: 'rapport-de-cael', name: 'Rapport de Cael', giver: 'npc-guetteur', elite: 'q-patriarche', level: 10, xp: 1000, gold: 50 },
      { quest: 'q-rapport-maelle', title: 'Le rapport de la passeuse', item: 'rapport-de-maelle', name: 'Rapport de Maëlle', giver: 'npc-passeuse', elite: 'q-vieille-ecaille', level: 12, xp: 1690, gold: 70 },
    ] as const;
    for (const c of cases) {
      const q = node.questById(c.quest)!;
      expect(q).toMatchObject({
        title: c.title, giver: c.giver, turnIn: 'npc-maire', minLevel: c.level, requires: [c.elite],
        startItems: [{ id: c.item, count: 1 }],
        objectives: [{ kind: 'deliver', target: c.item, count: 1 }],
        rewards: { xp: c.xp, gold: c.gold },
      });
      // Juste après la quête d'élite correspondante, dans le même bloc de zone.
      const eliteIndex = node.QUESTS.findIndex((x) => x.id === c.elite);
      expect(node.QUESTS.findIndex((x) => x.id === c.quest)).toBe(eliteIndex + 1);
      const item = node.itemById(c.item)!;
      expect(item).toMatchObject({ id: c.item, name: c.name, icon: '🧾' });
      expect(item.description).toContain('Aldric');
      expect(cf.questById(c.quest)).toEqual(q);
      expect(cf.itemById(c.item)).toEqual(item);
      expect(node.SELL[c.item]).toBeUndefined();
      // Proposée par l'avant-poste seulement après l'élite, au niveau requis.
      const done = [{ id: c.elite, progress: [1], acceptedAt: 1, completedAt: 2 }];
      expect(node.canAcceptQuest(q, [], c.level).ok).toBe(false);
      expect(node.canAcceptQuest(q, done, c.level - 1).ok).toBe(false);
      expect(node.canAcceptQuest(q, done, c.level).ok).toBe(true);
      expect(node.questOffers(c.giver, done, c.level).map((x) => x.id)).toContain(c.quest);
      expect(node.questOffers('npc-maire', done, c.level).map((x) => x.id)).not.toContain(c.quest);
      // Acceptation : l'objet de départ entre dans le sac ; remise au maire : consommé, récompense accordée.
      const accepted = node.acceptQuest(done, q, {}, 3);
      expect(accepted.items[c.item]).toBe(1);
      const state = accepted.quests.find((x) => x.id === c.quest)!;
      expect(node.questReady(q, state, accepted.items)).toBe(true);
      expect(node.questTurnIns('npc-maire', accepted.quests, accepted.items).map((x) => x.id)).toContain(c.quest);
      expect(node.questTurnIns(c.giver, accepted.quests, accepted.items).map((x) => x.id)).not.toContain(c.quest);
      const turned = node.turnInQuest(accepted.quests, q, accepted.items, 4);
      expect(turned.items[c.item]).toBeUndefined();
      expect(turned.quests.find((x) => x.id === c.quest)!.completedAt).toBe(4);
      const rewarded = node.applyQuestRewards(q, c.level, 0, 0, turned.items);
      expect(rewarded.gold).toBe(c.gold);
      expect(rewarded.xp).toBe(awardXp(c.level, 0, c.xp).xp);
    }
    // Les avertissements existants restent proposés en parallèle des rapports.
    const doneCael = [{ id: 'q-patriarche', progress: [1], acceptedAt: 1, completedAt: 2 }];
    expect(node.questOffers('npc-guetteur', doneCael, 10).map((x) => x.id)).toEqual(
      expect.arrayContaining(['q-rapport-cael', 'q-avertissement-cael']),
    );
    const doneMaelle = [{ id: 'q-vieille-ecaille', progress: [1], acceptedAt: 1, completedAt: 2 }];
    expect(node.questOffers('npc-passeuse', doneMaelle, 13).map((x) => x.id)).toEqual(
      expect.arrayContaining(['q-rapport-maelle', 'q-avertissement-maelle']),
    );
  });

  it('quête La médaille des Crêtes : Aldric → Halvard après Le rapport du veilleur (#362)', () => {
    const q = node.questById('q-medaille-cretes')!;
    const item = node.itemById('medaille-des-cretes')!;
    expect(item).toMatchObject({ id: 'medaille-des-cretes', name: 'Médaille des Crêtes' });
    expect(item.icon.length).toBeGreaterThan(0);
    expect(item.description).toContain('Halvard');
    expect(node.SELL['medaille-des-cretes']).toBeUndefined();
    expect(node.POTIONS['medaille-des-cretes']).toBeUndefined();
    for (const entries of Object.values(node.SHOPS)) {
      expect(entries.some((e) => e.item === 'medaille-des-cretes')).toBe(false);
    }
    expect(q).toMatchObject({
      giver: 'npc-maire', turnIn: 'npc-veilleur', minLevel: 15, requires: ['q-rapport'],
      startItems: [{ id: 'medaille-des-cretes', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'medaille-des-cretes', count: 1, label: 'Remettre la médaille à Halvard' }],
      rewards: { xp: 2250, gold: 150 },
    });
    expect(q.title).toBe('La médaille des Crêtes');
    expect(q.summary).toContain('Aldric');
    expect(q.zone).toBeUndefined();
    expect(q.daily).toBeUndefined();
    expect(q.rewards.xp).toBe(0.1 * 100 * 15 ** 2); // barème d'une livraison (docs/CONTENU.md)
    expect(cf.questById('q-medaille-cretes')).toEqual(q);
    expect(cf.ITEMS['medaille-des-cretes']).toEqual(item);

    const done = [{ id: 'q-rapport', progress: [1], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, [], 15).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 14).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 15).ok).toBe(true);
    expect(node.questOffers('npc-maire', done, 15).map((x) => x.id)).toContain('q-medaille-cretes');
    expect(node.questOffers('npc-veilleur', done, 15).map((x) => x.id)).not.toContain('q-medaille-cretes');
    expect(node.questOffers('npc-maire', [], 15).map((x) => x.id)).not.toContain('q-medaille-cretes');

    const accepted = node.acceptQuest(done, q, {}, 10);
    expect(accepted.items['medaille-des-cretes']).toBe(1);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-veilleur', accepted.quests, accepted.items).map((x) => x.id)).toContain('q-medaille-cretes');
    expect(node.questTurnIns('npc-maire', accepted.quests, accepted.items).map((x) => x.id)).not.toContain('q-medaille-cretes');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 11);
    expect(turned.items['medaille-des-cretes']).toBeUndefined();
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(11);
    const rewarded = node.applyQuestRewards(q, 15, 0, 0, turned.items);
    expect(rewarded.gold).toBe(150);
    expect(rewarded.xp).toBe(awardXp(15, 0, 2250).xp);
    expect(node.questOffers('npc-maire', turned.quests, 15).map((x) => x.id)).not.toContain('q-medaille-cretes');
  });

  it('quête Le rapport du chasseur : Rowan → Aldric après Sangliers en pagaille', () => {
    const q = node.questById('q-rapport-rowan')!;
    expect(q).toMatchObject({
      title: 'Le rapport du chasseur', giver: 'npc-chasseur', turnIn: 'npc-maire', minLevel: 1, requires: ['q-sangliers'],
      startItems: [{ id: 'rapport-de-rowan', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'rapport-de-rowan', count: 1 }],
      rewards: { xp: 40, gold: 8 },
    });
    const item = node.itemById('rapport-de-rowan')!;
    expect(item).toMatchObject({ id: 'rapport-de-rowan', name: 'Rapport de chasse', icon: '🧾' });
    expect(item.description).toContain('Aldric');
    expect(cf.questById('q-rapport-rowan')).toEqual(q);
    expect(cf.itemById('rapport-de-rowan')).toEqual(item);
    // Proposée par Rowan seulement une fois « Sangliers en pagaille » terminée.
    expect(node.canAcceptQuest(q, [], 1).ok).toBe(false);
    const done = [{ id: 'q-sangliers', progress: [6], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, done, 1).ok).toBe(true);
    expect(node.questOffers('npc-chasseur', done, 1).map((x) => x.id)).toContain('q-rapport-rowan');
    expect(node.questOffers('npc-maire', done, 1).map((x) => x.id)).not.toContain('q-rapport-rowan');
    // L'acceptation remet le rapport ; seul le maire peut le recevoir, et il est consommé.
    const accepted = node.acceptQuest(done, q, {}, 3);
    expect(accepted.items['rapport-de-rowan']).toBe(1);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-maire', accepted.quests, accepted.items).map((x) => x.id)).toContain('q-rapport-rowan');
    expect(node.questTurnIns('npc-chasseur', accepted.quests, accepted.items).map((x) => x.id)).not.toContain('q-rapport-rowan');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 4);
    expect(turned.items['rapport-de-rowan']).toBeUndefined();
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(4);
    const rewarded = node.applyQuestRewards(q, 1, 0, 0, turned.items);
    expect(rewarded.gold).toBe(8);
    expect(rewarded.xp).toBe(awardXp(1, 0, 40).xp);
  });

  it('Des crocs pour la forge : Bruni, niveau 5 après La lame du village et Sentiers sûrs, 6 crocs, 450 XP et 30 or', () => {
    const q = node.questById('q-crocs-forge')!;
    expect(q).toMatchObject({
      title: 'Des crocs pour la forge',
      summary: 'Bruni veut des crocs de loup pour denteler ses lames. Rapporte-lui-en de quoi travailler.',
      giver: 'npc-forgeron', turnIn: 'npc-forgeron', minLevel: 5, requires: ['q-lame', 'q-sentiers'],
      objectives: [{ kind: 'collect', target: 'croc-de-loup', count: 6, label: 'Récupérer des crocs de loup' }],
      rewards: { xp: 450, gold: 30 },
    });
    expect(q.daily).toBeUndefined();
    expect(q.rewards.xp).toBe(Math.round(0.18 * questScale(5)));
    expect(cf.questById('q-crocs-forge')).toEqual(q);
    const doneLame = [{ id: 'q-lame', progress: [1], acceptedAt: 1, completedAt: 2 }];
    const doneBoth = [...doneLame, { id: 'q-sentiers', progress: [8, 3], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, doneBoth, 4).ok).toBe(false);
    expect(node.canAcceptQuest(q, doneBoth, 5).ok).toBe(true);
    expect(node.canAcceptQuest(q, doneLame, 5).ok).toBe(false);
    expect(node.canAcceptQuest(q, [], 5).ok).toBe(false);
    expect(node.questOffers('npc-forgeron', doneBoth, 5).map((x) => x.id)).toContain('q-crocs-forge');
    expect(node.questOffers('npc-forgeron', doneLame, 5).map((x) => x.id)).not.toContain('q-crocs-forge');
    expect(node.questOffers('npc-forgeron', [], 5).map((x) => x.id)).not.toContain('q-crocs-forge');
    expect(node.questOffers('npc-garde', doneBoth, 5).map((x) => x.id)).not.toContain('q-crocs-forge');
    const accepted = node.acceptQuest(doneBoth, q, {}, 3);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, { 'croc-de-loup': 5 })).toBe(false);
    expect(node.questReady(q, state, { 'croc-de-loup': 6 })).toBe(true);
    expect(node.questTurnIns('npc-garde', accepted.quests, { 'croc-de-loup': 6 }).map((x) => x.id)).not.toContain('q-crocs-forge');
    expect(node.questTurnIns('npc-forgeron', accepted.quests, { 'croc-de-loup': 6 }).map((x) => x.id)).toContain('q-crocs-forge');
    const turned = node.turnInQuest(accepted.quests, q, { 'croc-de-loup': 6 }, 4, 0);
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(4);
    expect(turned.items['croc-de-loup']).toBeUndefined();
    const rewarded = node.applyQuestRewards(q, 5, 0, 0, turned.items);
    expect(rewarded.gold).toBe(30);
    expect(awardXp(5, 0, 450).xp).toBe(rewarded.xp);
    // Terminée : ni proposée ni rendable une seconde fois.
    expect(node.questOffers('npc-forgeron', turned.quests, 5).map((x) => x.id)).not.toContain('q-crocs-forge');
    expect(node.questTurnIns('npc-forgeron', turned.quests, { 'croc-de-loup': 6 }).map((x) => x.id)).not.toContain('q-crocs-forge');
    expect(node.canAcceptQuest(q, turned.quests, 5).ok).toBe(false);
  });

  it('Des essences pour la forge : Bruni, niveau 7 dans les Landes après Des crocs et La brume en flacon, 6 essences, 880 XP et 40 or', () => {
    const q = node.questById('q-essences-forge')!;
    expect(q).toMatchObject({
      title: 'Des essences pour la forge',
      giver: 'npc-forgeron', turnIn: 'npc-forgeron', zone: 'landes', minLevel: 7,
      requires: ['q-crocs-forge', 'q-essence'],
      objectives: [{ kind: 'collect', target: 'essence-de-brume', count: 6, label: 'Récupérer des essences de brume' }],
      rewards: { xp: 880, gold: 40 },
    });
    expect(q.daily).toBeUndefined();
    expect(q.rewards.xp).toBe(Math.round(0.18 * questScale(7) / 5) * 5);
    expect(cf.questById('q-essences-forge')).toEqual(q);
    const crocs = { id: 'q-crocs-forge', progress: [6], acceptedAt: 1, completedAt: 2 };
    const essence = { id: 'q-essence', progress: [4], acceptedAt: 1, completedAt: 2 };
    const done = [crocs, essence];
    expect(node.canAcceptQuest(q, [], 7).ok).toBe(false);
    expect(node.canAcceptQuest(q, [crocs], 7).ok).toBe(false);
    expect(node.canAcceptQuest(q, [essence], 7).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 6).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 7).ok).toBe(true);
    expect(node.questOffers('npc-forgeron', done, 7).map((x) => x.id)).toContain('q-essences-forge');
    expect(node.questOffers('npc-forgeron', [crocs], 7).map((x) => x.id)).not.toContain('q-essences-forge');
    expect(node.questOffers('npc-ermite', done, 7).map((x) => x.id)).not.toContain('q-essences-forge');
    // La chaîne de Griffes pour l’établi reste inchangée : elle ne dépend pas des essences.
    const griffes = node.questById('q-griffes-forge')!;
    expect(griffes.requires).toEqual(['q-crocs-forge']);
    expect(node.canAcceptQuest(griffes, done, 9).ok).toBe(true);
    const accepted = node.acceptQuest(done, q, {}, 3);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, { 'essence-de-brume': 5 })).toBe(false);
    expect(node.questReady(q, state, { 'essence-de-brume': 6 })).toBe(true);
    expect(node.objectiveProgress(q, state, { 'essence-de-brume': 6 })).toEqual([6]);
    expect(node.questTurnIns('npc-ermite', accepted.quests, { 'essence-de-brume': 6 }).map((x) => x.id)).not.toContain('q-essences-forge');
    expect(node.questTurnIns('npc-forgeron', accepted.quests, { 'essence-de-brume': 6 }).map((x) => x.id)).toContain('q-essences-forge');
    const turned = node.turnInQuest(accepted.quests, q, { 'essence-de-brume': 7 }, 4, 0);
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(4);
    expect(turned.items['essence-de-brume']).toBe(1);
    const rewarded = node.applyQuestRewards(q, 7, 0, 0, turned.items);
    expect(rewarded.gold).toBe(40);
    expect(awardXp(7, 0, 880).xp).toBe(rewarded.xp);
    expect(node.questOffers('npc-forgeron', turned.quests, 7).map((x) => x.id)).not.toContain('q-essences-forge');
    expect(node.canAcceptQuest(q, turned.quests, 7).ok).toBe(false);
  });

  it('Griffes pour l\'établi : Bruni, niveau 9 après Des crocs pour la forge, 6 griffes, 1 150 XP, 45 or et une potion majeure', () => {
    const q = node.questById('q-griffes-forge')!;
    expect(q).toMatchObject({
      title: 'Griffes pour l\'établi',
      giver: 'npc-forgeron', turnIn: 'npc-forgeron', zone: 'falaises', minLevel: 9, requires: ['q-crocs-forge'],
      objectives: [{ kind: 'collect', target: 'griffe-d-ours', count: 6 }],
      rewards: { xp: 1150, gold: 45, items: [{ id: 'potion-majeure', count: 1 }] },
    });
    expect(q.daily).toBeUndefined();
    expect(cf.questById('q-griffes-forge')).toEqual(q);
    const doneCrocs = [{ id: 'q-crocs-forge', progress: [6], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, doneCrocs, 8).ok).toBe(false);
    expect(node.canAcceptQuest(q, [], 9).ok).toBe(false);
    expect(node.canAcceptQuest(q, doneCrocs, 9).ok).toBe(true);
    expect(node.questOffers('npc-forgeron', doneCrocs, 9).map((x) => x.id)).toContain('q-griffes-forge');
    expect(node.questOffers('npc-forgeron', [], 9).map((x) => x.id)).not.toContain('q-griffes-forge');
    expect(node.questOffers('npc-garde', doneCrocs, 9).map((x) => x.id)).not.toContain('q-griffes-forge');
    const accepted = node.acceptQuest(doneCrocs, q, {}, 3);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, { 'griffe-d-ours': 5 })).toBe(false);
    expect(node.questReady(q, state, { 'griffe-d-ours': 6 })).toBe(true);
    expect(node.questTurnIns('npc-garde', accepted.quests, { 'griffe-d-ours': 6 }).map((x) => x.id)).not.toContain('q-griffes-forge');
    expect(node.questTurnIns('npc-forgeron', accepted.quests, { 'griffe-d-ours': 6 }).map((x) => x.id)).toContain('q-griffes-forge');
    const turned = node.turnInQuest(accepted.quests, q, { 'griffe-d-ours': 6 }, 4, 0);
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(4);
    expect(turned.items['griffe-d-ours']).toBeUndefined();
    const rewarded = node.applyQuestRewards(q, 9, 0, 0, turned.items);
    expect(rewarded.gold).toBe(45);
    expect(rewarded.items['potion-majeure']).toBe(1);
    expect(awardXp(9, 0, 1150).xp).toBe(rewarded.xp);
    expect(node.questOffers('npc-forgeron', turned.quests, 9).map((x) => x.id)).not.toContain('q-griffes-forge');
    expect(node.canAcceptQuest(q, turned.quests, 9).ok).toBe(false);
  });

  it('Des plaques pour la forge : Bruni, niveau 11 dans le Marais après Griffes pour l\'établi, 8 plaques, 2 180 XP, 70 or et une potion majeure', () => {
    const q = node.questById('q-plaques-forge')!;
    expect(q).toMatchObject({
      title: 'Des plaques pour la forge',
      giver: 'npc-forgeron', turnIn: 'npc-forgeron', zone: 'marais', minLevel: 11, requires: ['q-griffes-forge'],
      objectives: [{ kind: 'collect', target: 'plaque-de-carapace', count: 8 }],
      rewards: { xp: 2180, gold: 70, items: [{ id: 'potion-majeure', count: 1 }] },
    });
    expect(q.daily).toBeUndefined();
    expect(q.rewards.xp).toBe(Math.round(0.18 * questScale(11) / 5) * 5);
    expect(cf.questById('q-plaques-forge')).toEqual(q);
    const done = [{ id: 'q-griffes-forge', progress: [6], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, done, 10).ok).toBe(false);
    expect(node.canAcceptQuest(q, [], 11).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 11).ok).toBe(true);
    expect(node.questOffers('npc-forgeron', done, 11).map((x) => x.id)).toContain('q-plaques-forge');
    expect(node.questOffers('npc-forgeron', [], 11).map((x) => x.id)).not.toContain('q-plaques-forge');
    expect(node.questOffers('npc-garde', done, 11).map((x) => x.id)).not.toContain('q-plaques-forge');
    const accepted = node.acceptQuest(done, q, {}, 3);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, { 'plaque-de-carapace': 7 })).toBe(false);
    expect(node.questReady(q, state, { 'plaque-de-carapace': 8 })).toBe(true);
    expect(node.objectiveProgress(q, state, { 'plaque-de-carapace': 8 })).toEqual([8]);
    expect(node.questTurnIns('npc-garde', accepted.quests, { 'plaque-de-carapace': 8 }).map((x) => x.id)).not.toContain('q-plaques-forge');
    expect(node.questTurnIns('npc-forgeron', accepted.quests, { 'plaque-de-carapace': 8 }).map((x) => x.id)).toContain('q-plaques-forge');
    const turned = node.turnInQuest(accepted.quests, q, { 'plaque-de-carapace': 8 }, 4, 0);
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(4);
    expect(turned.items['plaque-de-carapace']).toBeUndefined();
    const rewarded = node.applyQuestRewards(q, 11, 0, 0, turned.items);
    expect(rewarded.gold).toBe(70);
    expect(rewarded.items['potion-majeure']).toBe(1);
    expect(awardXp(11, 0, 2180).xp).toBe(rewarded.xp);
    expect(node.questOffers('npc-forgeron', turned.quests, 11).map((x) => x.id)).not.toContain('q-plaques-forge');
    expect(node.canAcceptQuest(q, turned.quests, 11).ok).toBe(false);
  });

  it('Des fourrures pour la forge : Bruni, niveau 13 aux Crêtes après Des plaques pour la forge et Fourrures pour l\'hiver, 8 fourrures, 3 040 XP, 100 or et une grande potion', () => {
    const q = node.questById('q-fourrures-forge')!;
    expect(q).toMatchObject({
      title: 'Des fourrures pour la forge',
      giver: 'npc-forgeron', turnIn: 'npc-forgeron', zone: 'cretes', minLevel: 13,
      requires: ['q-plaques-forge', 'q-fourrures'],
      objectives: [{ kind: 'collect', target: 'fourrure-de-givre', count: 8, label: 'Récupérer des fourrures de givre' }],
      rewards: { xp: 3040, gold: 100, items: [{ id: 'potion-majeure', count: 1 }] },
    });
    expect(q.daily).toBeUndefined();
    expect(q.rewards.xp).toBe(Math.round(0.18 * questScale(13) / 5) * 5);
    expect(cf.questById('q-fourrures-forge')).toEqual(q);
    const plaques = { id: 'q-plaques-forge', progress: [8], acceptedAt: 1, completedAt: 2 };
    const fourrures = { id: 'q-fourrures', progress: [6], acceptedAt: 1, completedAt: 2 };
    const done = [plaques, fourrures];
    expect(node.canAcceptQuest(q, [], 13).ok).toBe(false);
    expect(node.canAcceptQuest(q, [plaques], 13).ok).toBe(false);
    expect(node.canAcceptQuest(q, [fourrures], 13).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 12).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 13).ok).toBe(true);
    expect(node.questOffers('npc-forgeron', done, 13).map((x) => x.id)).toContain('q-fourrures-forge');
    expect(node.questOffers('npc-forgeron', [plaques], 13).map((x) => x.id)).not.toContain('q-fourrures-forge');
    expect(node.questOffers('npc-garde', done, 13).map((x) => x.id)).not.toContain('q-fourrures-forge');
    const accepted = node.acceptQuest(done, q, {}, 3);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, { 'fourrure-de-givre': 7 })).toBe(false);
    expect(node.questReady(q, state, { 'fourrure-de-givre': 8 })).toBe(true);
    expect(node.objectiveProgress(q, state, { 'fourrure-de-givre': 8 })).toEqual([8]);
    expect(node.questTurnIns('npc-garde', accepted.quests, { 'fourrure-de-givre': 8 }).map((x) => x.id)).not.toContain('q-fourrures-forge');
    expect(node.questTurnIns('npc-forgeron', accepted.quests, { 'fourrure-de-givre': 8 }).map((x) => x.id)).toContain('q-fourrures-forge');
    const turned = node.turnInQuest(accepted.quests, q, { 'fourrure-de-givre': 8 }, 4, 0);
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(4);
    expect(turned.items['fourrure-de-givre']).toBeUndefined();
    const rewarded = node.applyQuestRewards(q, 13, 0, 0, turned.items);
    expect(rewarded.gold).toBe(100);
    expect(rewarded.items['potion-majeure']).toBe(1);
    expect(awardXp(13, 0, 3040).xp).toBe(rewarded.xp);
    expect(node.questOffers('npc-forgeron', turned.quests, 13).map((x) => x.id)).not.toContain('q-fourrures-forge');
    expect(node.canAcceptQuest(q, turned.quests, 13).ok).toBe(false);
  });

  it('La porte et l’eau chaude : Halvard, niveau 14 après Fourrures pour l’hiver, visites des Sources fumantes puis de l’Arche de Givre, 1 960 XP et 60 or', () => {
    const q = node.questById('q-porte-et-source')!;
    expect(q).toEqual({
      id: 'q-porte-et-source',
      title: 'La porte et l’eau chaude',
      summary: 'Halvard ne dort plus, et ce n’est plus la garnison qui le tient éveillé : va voir si la porte de givre tient toujours et si l’eau des sources fume encore.',
      giver: 'npc-veilleur', turnIn: 'npc-veilleur', minLevel: 14, requires: ['q-fourrures'],
      objectives: [
        { kind: 'visit', target: 'sources-fumantes', count: 1, label: 'Atteindre les Sources fumantes' },
        { kind: 'visit', target: 'arche-de-givre', count: 1, label: 'Passer sous l’Arche de Givre' },
      ],
      rewards: { xp: 1960, gold: 60 },
    });
    expect(q.zone).toBeUndefined();
    expect(q.daily).toBeUndefined();
    expect(q.rewards.xp).toBe(Math.round(0.1 * questScale(14) / 5) * 5);
    expect(cf.questById('q-porte-et-source')).toEqual(q);

    const fourrures = { id: 'q-fourrures', progress: [6], acceptedAt: 1, completedAt: 2 };
    const done = [fourrures];
    expect(node.canAcceptQuest(q, [], 14).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 13).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 14).ok).toBe(true);
    expect(node.questOffers('npc-veilleur', done, 14).map((x) => x.id)).toContain('q-porte-et-source');
    expect(node.questOffers('npc-veilleur', [], 14).map((x) => x.id)).not.toContain('q-porte-et-source');
    expect(node.questOffers('npc-veilleur', done, 13).map((x) => x.id)).not.toContain('q-porte-et-source');
    for (const n of node.NPCS.filter((x) => x.id !== 'npc-veilleur')) {
      expect(node.questOffers(n.id, done, 14).map((x) => x.id), n.id).not.toContain('q-porte-et-source');
    }

    const accepted = node.acceptQuest(done, q, {}, 10);
    let quests = accepted.quests;
    const stateOf = () => quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, stateOf(), accepted.items)).toBe(false);
    let step = node.recordVisit(quests, 'sources-fumantes');
    expect(step.touched).toEqual(['q-porte-et-source']);
    quests = step.quests;
    expect(stateOf().progress).toEqual([1, 0]);
    expect(node.questReady(q, stateOf(), accepted.items)).toBe(false);
    step = node.recordVisit(quests, 'arche-de-givre');
    expect(step.touched).toEqual(['q-porte-et-source']);
    quests = step.quests;
    expect(stateOf().progress).toEqual([1, 1]);
    expect(node.questReady(q, stateOf(), accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-veilleur', quests, accepted.items).map((x) => x.id)).toContain('q-porte-et-source');
    expect(node.questTurnIns('npc-maire', quests, accepted.items).map((x) => x.id)).not.toContain('q-porte-et-source');

    const turned = node.turnInQuest(quests, q, accepted.items, 14, 0);
    expect(turned.items).toEqual({});
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(14);
    const rewarded = node.applyQuestRewards(q, 14, 0, 0, turned.items);
    expect(rewarded.gold).toBe(60);
    expect(rewarded.items).toEqual({});
    expect(rewarded.xp).toBe(awardXp(14, 0, 1960).xp);
    expect(node.questOffers('npc-veilleur', turned.quests, 14).map((x) => x.id)).not.toContain('q-porte-et-source');

    const halvard = node.npcById('npc-veilleur')!;
    const line = halvard.story!.find((l) => l.after === 'q-porte-et-source')!;
    expect(line.text).toBe('La porte tient, l’eau fume encore. Tu as vérifié les deux sans qu’il m’en coûte un pas. L’eau soigne tout, sauf l’ennui ; je reste donc malade.');
    expect(line.text.length).toBe(143);
    expect(node.npcGreeting(halvard, 0, line.text)).toBe(line.text);
    const after = halvard.story!.map((l) => l.after);
    expect(after.indexOf('q-fourrures')).toBeLessThan(after.indexOf('q-porte-et-source'));
    expect(after.indexOf('q-porte-et-source')).toBeLessThan(after.indexOf('q-griffe-blanche'));
  });

  it('Plaques pour le bac : Maëlle, niveau 11 après Les dos de pierre, 6 plaques, 2 180 XP et 70 or', () => {
    const q = node.questById('q-plaques-carapace')!;
    expect(q).toMatchObject({
      title: 'Plaques pour le bac',
      giver: 'npc-passeuse', turnIn: 'npc-passeuse', zone: 'marais', minLevel: 11, requires: ['q-dos-de-pierre'],
      objectives: [{ kind: 'collect', target: 'plaque-de-carapace', count: 6 }],
      rewards: { xp: 2180, gold: 70 },
    });
    expect(q.daily).toBeUndefined();
    expect(q.rewards.xp).toBe(Math.round(0.18 * questScale(11) / 5) * 5);
    expect(cf.questById('q-plaques-carapace')).toEqual(q);
    const done = [{ id: 'q-dos-de-pierre', progress: [6], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, done, 10).ok).toBe(false);
    expect(node.canAcceptQuest(q, [], 11).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 11).ok).toBe(true);
    expect(node.questOffers('npc-passeuse', done, 11).map((x) => x.id)).toContain('q-plaques-carapace');
    expect(node.questOffers('npc-maire', done, 11).map((x) => x.id)).not.toContain('q-plaques-carapace');
    const accepted = node.acceptQuest(done, q, {}, 3);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, { 'plaque-de-carapace': 5 })).toBe(false);
    expect(node.questReady(q, state, { 'plaque-de-carapace': 6 })).toBe(true);
    expect(node.objectiveProgress(q, state, { 'plaque-de-carapace': 6 })).toEqual([6]);
    expect(node.questTurnIns('npc-maire', accepted.quests, { 'plaque-de-carapace': 6 }).map((x) => x.id)).not.toContain('q-plaques-carapace');
    expect(node.questTurnIns('npc-passeuse', accepted.quests, { 'plaque-de-carapace': 6 }).map((x) => x.id)).toContain('q-plaques-carapace');
    const turned = node.turnInQuest(accepted.quests, q, { 'plaque-de-carapace': 6 }, 4, 0);
    expect(turned.quests.find((x) => x.id === q.id)!.completedAt).toBe(4);
    expect(turned.items['plaque-de-carapace']).toBeUndefined();
    const rewarded = node.applyQuestRewards(q, 11, 0, 0, turned.items);
    expect(rewarded.gold).toBe(70);
    expect(awardXp(11, 0, 2180).xp).toBe(rewarded.xp);
    expect(node.questOffers('npc-passeuse', turned.quests, 11).map((x) => x.id)).not.toContain('q-plaques-carapace');
    expect(node.canAcceptQuest(q, turned.quests, 11).ok).toBe(false);
  });

  it('Ordre pour les Bois des Ombres : Aldric → Tomas, niveau 4 après La lame, 160 XP et 20 or', () => {
    const item = node.itemById('ordre-du-maire')!;
    expect(item).toMatchObject({ id: 'ordre-du-maire', name: 'Ordre scellé du maire', icon: '✉️' });
    expect(item.description).toContain('Tomas');
    expect(cf.itemById('ordre-du-maire')).toEqual(item);

    const q = node.questById('q-ordre-tomas')!;
    expect(q).toMatchObject({
      title: 'Ordre pour les Bois des Ombres', giver: 'npc-maire', turnIn: 'npc-garde',
      minLevel: 4, requires: ['q-lame'], startItems: [{ id: 'ordre-du-maire', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'ordre-du-maire', count: 1, label: 'Remettre l’ordre à Tomas' }],
      rewards: { xp: 160, gold: 20 },
    });
    expect(q.summary).toContain('Tomas');
    expect(cf.questById('q-ordre-tomas')).toEqual(q);

    // Disponible chez Aldric seulement : niveau 4 et « La lame du village » terminée.
    const done = [{ id: 'q-lame', progress: [1], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(q, [], 4).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 3).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 4).ok).toBe(true);
    expect(node.questOffers('npc-maire', done, 4).map((x) => x.id)).toContain('q-ordre-tomas');
    expect(node.questOffers('npc-maire', done, 3).map((x) => x.id)).not.toContain('q-ordre-tomas');
    expect(node.questOffers('npc-garde', done, 4).map((x) => x.id)).not.toContain('q-ordre-tomas');

    // Acceptation : un ordre scellé ; remise à Tomas contre XP et or.
    const accepted = node.acceptQuest(done, q, {}, 10);
    expect(accepted.items).toEqual({ 'ordre-du-maire': 1 });
    expect(node.countItem(accepted.items, 'ordre-du-maire')).toBe(1);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-garde', accepted.quests, accepted.items).map((x) => x.id)).toContain('q-ordre-tomas');
    expect(node.questTurnIns('npc-maire', accepted.quests, accepted.items).map((x) => x.id)).not.toContain('q-ordre-tomas');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 20);
    expect(node.countItem(turned.items, 'ordre-du-maire')).toBe(0);
    expect(turned.quests.find((x) => x.id === q.id)?.completedAt).toBe(20);
    const rewarded = node.applyQuestRewards(q, 4, 0, 0, turned.items, turned.reputation);
    expect(rewarded.gold).toBe(20);
    expect(rewarded.xp).toBe(160);
    expect(rewarded.level).toBe(4);

    // Abandon : l'ordre non remis est retiré, la quête redevient acceptable chez Aldric.
    let items = { ...accepted.items };
    for (const it of q.startItems ?? []) items = node.removeItem(items, it.id, it.count);
    const abandoned = accepted.quests.filter((x) => x.id !== q.id);
    expect(node.countItem(items, 'ordre-du-maire')).toBe(0);
    expect(node.canAcceptQuest(q, abandoned, 4).ok).toBe(true);
    expect(node.questOffers('npc-maire', abandoned, 4).map((x) => x.id)).toContain('q-ordre-tomas');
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

describe('quête de collecte « Des bois pour les lances » (#257)', () => {
  const q = node.questById('q-bois-cerf')!;
  const done = [{ id: 'q-seigneurs', progress: [6], acceptedAt: 1, completedAt: 2 }];

  it('définition : Halvard, niveau 14 après « Les seigneurs des crêtes », 6 bois, 3 530 XP et 100 or', () => {
    expect(q).toMatchObject({
      id: 'q-bois-cerf',
      title: 'Des bois pour les lances',
      giver: 'npc-veilleur',
      turnIn: 'npc-veilleur',
      zone: 'cretes',
      minLevel: 14,
      requires: ['q-seigneurs'],
      objectives: [{ kind: 'collect', target: 'bois-de-cerf', count: 6, label: 'Récupérer des bois de cerf givré' }],
      rewards: { xp: 3530, gold: 100 },
    });
    expect(q.summary).toContain('Halvard');
    expect(q.rewards.items).toBeUndefined();
    expect(q.rewards.xp).toBe(Math.round(0.18 * questScale(14) / 5) * 5);
    expect(cf.questById('q-bois-cerf')).toEqual(q);
    expect(cf.QUESTS).toEqual(node.QUESTS);
  });

  it('prérequis : refusée avant le niveau 14, avant « Les seigneurs des crêtes » ou journal plein ; acceptée ensuite', () => {
    const full = Array.from({ length: node.MAX_ACTIVE_QUESTS }, (_, i) => ({ id: `x${i}`, progress: [], acceptedAt: 0 }));
    expect(node.canAcceptQuest(q, done, 13).ok).toBe(false);
    expect(node.canAcceptQuest(q, [], 14).ok).toBe(false);
    expect(node.canAcceptQuest(q, [...done, ...full], 14).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 14).ok).toBe(true);
    expect(node.questOffers('npc-veilleur', done, 14).map((x) => x.id)).toContain('q-bois-cerf');
    expect(node.questOffers('npc-veilleur', done, 13).map((x) => x.id)).not.toContain('q-bois-cerf');
    expect(node.questOffers('npc-veilleur', [], 14).map((x) => x.id)).not.toContain('q-bois-cerf');
    expect(node.questOffers('npc-passeuse', done, 14).map((x) => x.id)).not.toContain('q-bois-cerf');
  });

  it('rendu : 6 bois consommés, 3 530 XP, 100 or et +5 de réputation d’Edda', () => {
    const accepted = node.acceptQuest(done, q, { 'bois-de-cerf': 7 }, 10);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, { 'bois-de-cerf': 5 })).toBe(false);
    expect(node.objectiveProgress(q, state, { 'bois-de-cerf': 7 })).toEqual([6]);
    expect(node.questReady(q, state, { 'bois-de-cerf': 6 })).toBe(true);
    expect(node.questTurnIns('npc-veilleur', accepted.quests, accepted.items).map((x) => x.id)).toContain('q-bois-cerf');
    expect(node.questTurnIns('npc-passeuse', accepted.quests, accepted.items).map((x) => x.id)).not.toContain('q-bois-cerf');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 20);
    expect(turned.quests.find((x) => x.id === q.id)?.completedAt).toBe(20);
    expect(node.countItem(turned.items, 'bois-de-cerf')).toBe(1);
    expect(turned.reputation).toBe(5);
    const rewarded = node.applyQuestRewards(q, 14, 0, 0, turned.items);
    expect(rewarded.xp).toBe(3530);
    expect(rewarded.level).toBe(14);
    expect(rewarded.gold).toBe(100);
    expect(rewarded.items).toEqual(turned.items);
  });
});

describe('quête de forge « Des bois pour la forge » (#336)', () => {
  const q = node.questById('q-bois-forge')!;
  const fourruresForge = { id: 'q-fourrures-forge', progress: [8], acceptedAt: 1, completedAt: 2 };
  const boisCerf = { id: 'q-bois-cerf', progress: [6], acceptedAt: 1, completedAt: 2 };
  const done = [fourruresForge, boisCerf];

  it('définition : Bruni, niveau 14 aux Crêtes après les deux quêtes, 6 bois, 3 530 XP, 100 or et une grande potion', () => {
    expect(q).toMatchObject({
      id: 'q-bois-forge',
      title: 'Des bois pour la forge',
      giver: 'npc-forgeron', turnIn: 'npc-forgeron', zone: 'cretes', minLevel: 14,
      requires: ['q-fourrures-forge', 'q-bois-cerf'],
      objectives: [{ kind: 'collect', target: 'bois-de-cerf', count: 6, label: 'Récupérer des bois de cerf givré' }],
      rewards: { xp: 3530, gold: 100, items: [{ id: 'potion-majeure', count: 1 }] },
    });
    expect(q.summary).toContain('Bruni');
    expect(q.daily).toBeUndefined();
    expect(q.rewards.xp).toBe(Math.round(0.18 * questScale(14) / 5) * 5);
    expect(cf.questById('q-bois-forge')).toEqual(q);
    expect(cf.QUESTS).toEqual(node.QUESTS);
  });

  it('prérequis : refusée sans l’une des deux quêtes ou avant le niveau 14, proposée chez Bruni seulement', () => {
    expect(node.canAcceptQuest(q, [], 14).ok).toBe(false);
    expect(node.canAcceptQuest(q, [fourruresForge], 14).ok).toBe(false);
    expect(node.canAcceptQuest(q, [boisCerf], 14).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 13).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 14).ok).toBe(true);
    expect(node.questOffers('npc-forgeron', done, 14).map((x) => x.id)).toContain('q-bois-forge');
    expect(node.questOffers('npc-forgeron', [fourruresForge], 14).map((x) => x.id)).not.toContain('q-bois-forge');
    expect(node.questOffers('npc-veilleur', done, 14).map((x) => x.id)).not.toContain('q-bois-forge');
  });

  it('rendu : 6 bois consommés chez Bruni, 3 530 XP, 100 or et une grande potion', () => {
    const accepted = node.acceptQuest(done, q, { 'bois-de-cerf': 7 }, 10);
    const state = accepted.quests.find((x) => x.id === q.id)!;
    expect(node.questReady(q, state, { 'bois-de-cerf': 5 })).toBe(false);
    expect(node.objectiveProgress(q, state, { 'bois-de-cerf': 7 })).toEqual([6]);
    expect(node.questReady(q, state, { 'bois-de-cerf': 6 })).toBe(true);
    expect(node.questTurnIns('npc-veilleur', accepted.quests, accepted.items).map((x) => x.id)).not.toContain('q-bois-forge');
    expect(node.questTurnIns('npc-forgeron', accepted.quests, accepted.items).map((x) => x.id)).toContain('q-bois-forge');
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 20);
    expect(turned.quests.find((x) => x.id === q.id)?.completedAt).toBe(20);
    expect(node.countItem(turned.items, 'bois-de-cerf')).toBe(1);
    const rewarded = node.applyQuestRewards(q, 14, 0, 0, turned.items);
    expect(rewarded.xp).toBe(3530);
    expect(rewarded.gold).toBe(100);
    expect(rewarded.items['potion-majeure']).toBe(1);
    expect(node.questOffers('npc-forgeron', turned.quests, 14).map((x) => x.id)).not.toContain('q-bois-forge');
  });
});

describe('quête de collecte croisée « Les grigris de Mira » (#301)', () => {
  const q = node.questById('q-grigris-mira')!;
  const done = [
    { id: 'q-colis-eclaireur', progress: [1], acceptedAt: 1, completedAt: 2 },
    { id: 'q-essence', progress: [4], acceptedAt: 1, completedAt: 2 },
  ];

  it('définition : Mira, niveau 7 après « Un colis pour l’éclaireur » et « La brume en flacon », 3 crocs et 3 essences, 880 XP et 40 or', () => {
    expect(q).toMatchObject({
      id: 'q-grigris-mira',
      title: 'Les grigris de Mira',
      giver: 'npc-marchande',
      turnIn: 'npc-marchande',
      minLevel: 7,
      requires: ['q-colis-eclaireur', 'q-essence'],
      objectives: [
        { kind: 'collect', target: 'croc-de-loup', count: 3, label: 'Récupérer des crocs de loup' },
        { kind: 'collect', target: 'essence-de-brume', count: 3, label: 'Récupérer des essences de brume' },
      ],
      rewards: { xp: 880, gold: 40 },
    });
    expect(q.summary).toMatch(/Mira/);
    expect(q.zone).toBeUndefined();
    expect(q.daily).toBeUndefined();
    expect(q.startItems).toBeUndefined();
    expect(q.rewards.items).toBeUndefined();
    expect(q.rewards.xp).toBe(Math.round(0.18 * questScale(7) / 5) * 5);
    expect(cf.questById('q-grigris-mira')).toEqual(q);
    expect(cf.QUESTS).toEqual(node.QUESTS);
  });

  it('prérequis : proposée par Mira seule au niveau 7 après ses deux prérequis', () => {
    const colis = { id: 'q-colis-eclaireur', progress: [1], acceptedAt: 1, completedAt: 2 };
    const essence = { id: 'q-essence', progress: [4], acceptedAt: 1, completedAt: 2 };
    expect(node.canAcceptQuest(q, [], 7).ok).toBe(false);
    expect(node.canAcceptQuest(q, [colis], 7).ok).toBe(false);
    expect(node.canAcceptQuest(q, [essence], 7).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 6).ok).toBe(false);
    expect(node.canAcceptQuest(q, done, 7).ok).toBe(true);
    expect(node.questOffers('npc-marchande', done, 7).map((x) => x.id)).toContain('q-grigris-mira');
    expect(node.questOffers('npc-marchande', done, 6).map((x) => x.id)).not.toContain('q-grigris-mira');
    expect(node.questOffers('npc-marchande', [colis], 7).map((x) => x.id)).not.toContain('q-grigris-mira');
    expect(node.questOffers('npc-marchande', [essence], 7).map((x) => x.id)).not.toContain('q-grigris-mira');
    expect(node.questOffers('npc-marchande', [], 7).map((x) => x.id)).not.toContain('q-grigris-mira');
    for (const npc of node.NPCS.filter((n) => n.id !== 'npc-marchande')) {
      expect(node.questOffers(npc.id, done, 7).map((x) => x.id), npc.id).not.toContain('q-grigris-mira');
    }
  });

  it('comptage et rendu : exige les deux quantités, retire 3 de chaque, accorde 880 XP et 40 or une seule fois', () => {
    const accepted = node.acceptQuest(done, q, { 'croc-de-loup': 5, 'essence-de-brume': 4 }, 10);
    expect(accepted.items).toEqual({ 'croc-de-loup': 5, 'essence-de-brume': 4 });
    const state = accepted.quests.find((x) => x.id === 'q-grigris-mira')!;
    expect(node.objectiveProgress(q, state, accepted.items)).toEqual([3, 3]);
    expect(node.questReady(q, state, { 'croc-de-loup': 3, 'essence-de-brume': 2 })).toBe(false);
    expect(node.questReady(q, state, { 'croc-de-loup': 2, 'essence-de-brume': 3 })).toBe(false);
    expect(node.questReady(q, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-marchande', accepted.quests, accepted.items).map((x) => x.id)).toContain('q-grigris-mira');
    expect(node.questTurnIns('npc-ermite', accepted.quests, accepted.items).map((x) => x.id)).not.toContain('q-grigris-mira');
    expect(node.questTurnIns('npc-eclaireur', accepted.quests, accepted.items).map((x) => x.id)).not.toContain('q-grigris-mira');
    // Abandon : la quête redevient disponible, aucun objet perdu.
    const abandoned = accepted.quests.filter((x) => x.id !== 'q-grigris-mira');
    expect(node.questOffers('npc-marchande', abandoned, 7).map((x) => x.id)).toContain('q-grigris-mira');
    expect(accepted.items).toEqual({ 'croc-de-loup': 5, 'essence-de-brume': 4 });
    const turned = node.turnInQuest(accepted.quests, q, accepted.items, 20);
    expect(turned.quests.find((x) => x.id === 'q-grigris-mira')!.completedAt).toBe(20);
    expect(node.countItem(turned.items, 'croc-de-loup')).toBe(2);
    expect(node.countItem(turned.items, 'essence-de-brume')).toBe(1);
    const rewarded = node.applyQuestRewards(q, 7, 0, 0, turned.items);
    expect(rewarded.xp).toBe(awardXp(7, 0, 880).xp);
    expect(rewarded.gold).toBe(40);
    expect(rewarded.items).toEqual(turned.items);
    // Terminée : ni proposée ni rendable une seconde fois.
    expect(node.questOffers('npc-marchande', turned.quests, 7).map((x) => x.id)).not.toContain('q-grigris-mira');
    expect(node.questTurnIns('npc-marchande', turned.quests, accepted.items).map((x) => x.id)).not.toContain('q-grigris-mira');
    expect(node.canAcceptQuest(q, turned.quests, 7).ok).toBe(false);
  });
});

describe('grand monde : Valombre, Hameau du Gué, lieux-dits', () => {
  const ordinary = node.QUESTS.filter((q) => !q.daily);

  it('toutes les quêtes s’enchaînent du niveau 1 au niveau 16, sans objet de quête oublié dans le sac', () => {
    let quests: node.QuestState[] = [];
    let items: Record<string, number> = {};
    for (let level = 1; level <= 16; level += 1) {
      for (let q = ordinary.find((x) => node.canAcceptQuest(x, quests, level).ok); q; q = ordinary.find((x) => node.canAcceptQuest(x, quests, level).ok)) {
        const def = q;
        const taken = node.acceptQuest(quests, def, items, 1);
        items = def.objectives.reduce((bag, o) => (o.kind === 'collect' ? node.addItem(bag, o.target, o.count) : bag), taken.items);
        let state = taken.quests.find((s) => s.id === def.id)!;
        for (const o of def.objectives) {
          if (o.kind === 'visit') state = node.recordVisit([state], o.target).quests[0];
          for (let k = 0; o.kind === 'kill' && k < o.count; k += 1) state = node.recordKill([state], o.target).quests[0];
        }
        expect(node.questReady(def, state, items), def.id).toBe(true);
        const done = node.turnInQuest(taken.quests.map((s) => (s.id === def.id ? state : s)), def, items, 2);
        quests = done.quests; items = done.items;
      }
    }
    expect(quests.filter((s) => s.completedAt).map((s) => s.id).sort()).toEqual(ordinary.map((q) => q.id).sort());
    expect(items).toEqual({});
  });

  it('premiers pas : une seule quête proposée au niveau 1, puis un choix qui reste court', () => {
    const most = [0, 1, 4, 5]; // au plus, tous PNJ confondus, par niveau
    const quests: node.QuestState[] = [];
    for (let level = 1, xp = 0; level < most.length;) {
      const open = ordinary.filter((q) => node.canAcceptQuest(q, quests, level).ok), next = open[0];
      expect(open.length, `niveau ${level}, après ${quests.at(-1)?.id} : ${open.map((q) => q.id)}`).toBeLessThanOrEqual(most[level]);
      if (next) quests.push({ id: next.id, progress: next.objectives.map((o) => o.count), acceptedAt: 1, completedAt: 2 });
      // Les bêtes d'une chasse, ou celles qu'il faut pour récolter, rapportent aussi ; rien à faire : on chasse jusqu'au niveau suivant.
      const hunt = (next?.objectives ?? []).reduce((n, o) => n + (o.kind === 'kill' || o.kind === 'collect' ? o.count * mobs.MOB_TYPES.sanglier.xp : 0), 0);
      ({ level, xp } = awardXp(level, xp, next ? next.rewards.xp + hunt : xpToNext(level) - xp));
    }
  });

  it('chaîne d’Isaure : dix quêtes, d’un pli d’Halvard aux noms rendus au maire', () => {
    const isaure = ordinary.filter((q) => [q.giver, q.turnIn].includes('npc-chroniqueuse'));
    expect(isaure).toHaveLength(10);
    expect(isaure[0]).toMatchObject({ id: 'q-pli-isaure', giver: 'npc-veilleur', minLevel: 15, startItems: [{ id: 'pli-d-halvard', count: 1 }] });
    expect(isaure.at(-1)).toMatchObject({ id: 'q-noms', turnIn: 'npc-maire', minLevel: 16, startItems: [{ id: 'chronique-de-valombre', count: 1 }] });
    expect(new Set(isaure.flatMap((q) => q.objectives.map((o) => o.kind)))).toEqual(new Set(['deliver', 'kill', 'collect', 'visit']));
  });

  it('visite : seul le lieu visé compte ; la quête est prête quand tous sont vus', () => {
    const q = node.questById('q-neuf-pierres')!;
    let { quests } = node.acceptQuest([], q, {}, 1);
    expect(node.recordVisit(quests, 'croisee').touched).toEqual([]);
    quests = node.recordVisit(quests, 'cercle-des-anciens').quests;
    expect([quests[0].progress, node.questReady(q, quests[0], {})]).toEqual([[0, 1], false]);
    quests = node.recordVisit(node.recordVisit(quests, 'cercle-des-anciens').quests, 'chene-pere').quests;
    expect([quests[0].progress, node.questReady(q, quests[0], {})]).toEqual([[1, 1], true]);
  });

  it('répliques : chaque PNJ se souvient d’au moins deux quêtes, dans l’ordre où on les vit', () => {
    for (const n of node.NPCS) {
      const after = (n.story ?? []).map((l) => node.questById(l.after)!);
      expect(after.length, n.id).toBeGreaterThanOrEqual(2);
      const levels = after.map((q) => q.minLevel ?? 1);
      expect(levels, n.id).toEqual([...levels].sort((a, b) => a - b));
      for (const l of n.story!) expect(l.text.length, `${n.id} : ${l.after}`).toBeLessThanOrEqual(160);
    }
    const odon = node.npcById('npc-aubergiste')!, line = odon.story![0].text;
    expect(node.npcGreeting(odon, 25, line)).toBe(`${line} ${odon.dialogues![0].text}`);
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

  it('avertissement de Tomas : livraison des Bois des Ombres vers Ysolde', () => {
    const def = node.questById('q-avertissement-tomas')!;
    expect(def).toMatchObject({
      title: 'Avertissement pour les Landes',
      giver: 'npc-garde', turnIn: 'npc-ermite', minLevel: 6, requires: ['q-ours'],
      startItems: [{ id: 'avertissement-de-tomas', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'avertissement-de-tomas', count: 1 }],
    });
    expect(def.zone).toBeUndefined();
    expect(def.rewards.xp).toBeGreaterThan(0);
    expect(def.rewards.gold).toBeGreaterThan(0);
    expect(def.rewards.items).toBeUndefined();
    expect(node.ITEMS['avertissement-de-tomas']).toMatchObject({ name: expect.any(String), icon: expect.any(String), description: expect.any(String) });
    expect(node.SELL['avertissement-de-tomas']).toBeUndefined();

    const done = [{ id: 'q-ours', progress: [4], acceptedAt: 1, completedAt: 2 }];
    expect(node.canAcceptQuest(def, [], 6).ok).toBe(false); // prérequis manquant
    expect(node.canAcceptQuest(def, done, 5).ok).toBe(false); // niveau trop bas
    expect(node.canAcceptQuest(def, done, 6).ok).toBe(true);
    expect(node.questOffers('npc-garde', done, 6).map((q) => q.id)).toContain(def.id);

    const accepted = node.acceptQuest(done, def, {}, 10);
    expect(node.countItem(accepted.items, 'avertissement-de-tomas')).toBe(1);
    expect(node.questTurnIns('npc-ermite', accepted.quests, accepted.items).map((q) => q.id)).toContain(def.id);
    const turned = node.turnInQuest(accepted.quests, def, accepted.items, 20);
    expect(node.countItem(turned.items, 'avertissement-de-tomas')).toBe(0);
    expect(turned.quests.find((q) => q.id === def.id)?.completedAt).toBe(20);
    const rewarded = node.applyQuestRewards(def, 6, 0, 0, turned.items);
    expect(rewarded.xp).toBeGreaterThan(0);
    expect(rewarded.gold).toBe(def.rewards.gold);
    // Parité et absence de potion dans les récompenses.
    expect(cf.questById(def.id)).toEqual(def);
    expect(rewarded.items).toEqual(turned.items);
  });
});

describe('quête du colis de Mira pour Perrin (#193)', () => {
  const colis = node.questById('q-colis-eclaireur')!;
  const before = [{ id: 'q-graines-sylvie', progress: [1], acceptedAt: 1, completedAt: 2 }];

  it('objet de quête lisible, ni soin ni vendable', () => {
    const item = node.ITEMS['colis-de-mira'];
    expect(item).toMatchObject({ id: 'colis-de-mira', name: 'Colis de marchandises' });
    expect(item.icon.length).toBeGreaterThan(0);
    expect(item.description).toMatch(/Perrin/);
    expect(node.POTIONS['colis-de-mira']).toBeUndefined();
    expect(node.SELL['colis-de-mira']).toBeUndefined();
    for (const entries of Object.values(node.SHOPS)) {
      expect(entries.some((e) => e.item === 'colis-de-mira')).toBe(false);
    }
  });

  it('Mira la propose après les graines de Sylvie, au niveau 2, Perrin la reçoit', () => {
    expect(colis).toMatchObject({
      giver: 'npc-marchande', turnIn: 'npc-eclaireur', minLevel: 2, requires: ['q-graines-sylvie'],
      startItems: [{ id: 'colis-de-mira', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'colis-de-mira', count: 1 }],
    });
    expect(colis.zone).toBeUndefined();
    expect(node.questOffers('npc-marchande', [], 2).map((q) => q.id)).not.toContain('q-colis-eclaireur');
    expect(node.questOffers('npc-marchande', before, 1).map((q) => q.id)).not.toContain('q-colis-eclaireur');
    expect(node.questOffers('npc-marchande', before, 2).map((q) => q.id)).toContain('q-colis-eclaireur');
  });

  it('livraison : 10 % de questScale(2), colis consommé au rendu', () => {
    expect(colis.rewards).toEqual({ xp: 40, gold: 10 });
    expect(colis.rewards.xp).toBe(Math.round(0.1 * questScale(2)));
    const accepted = node.acceptQuest(before, colis, {}, 10);
    expect(node.countItem(accepted.items, 'colis-de-mira')).toBe(1);
    const state = accepted.quests.find((q) => q.id === 'q-colis-eclaireur')!;
    expect(node.questReady(colis, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-eclaireur', accepted.quests, accepted.items).map((q) => q.id)).toContain('q-colis-eclaireur');
    const turned = node.turnInQuest(accepted.quests, colis, accepted.items, 20);
    expect(node.countItem(turned.items, 'colis-de-mira')).toBe(0);
    expect(turned.quests.find((q) => q.id === 'q-colis-eclaireur')!.completedAt).toBe(20);
    expect(cf.questById('q-colis-eclaireur')).toEqual(colis);
    expect(cf.ITEMS['colis-de-mira']).toEqual(node.ITEMS['colis-de-mira']);
  });
});

describe('quête La voix du village : Aldric → Edda après « La lame du village » (#285)', () => {
  const quest = node.questById('q-proclamation-edda')!;
  const before = [{ id: 'q-lame', progress: [1], acceptedAt: 1, completedAt: 2 }];

  it('objet de quête lisible, ni soin ni vendable, et texte qui cite les contrats du jour', () => {
    const item = node.itemById('proclamation-du-maire')!;
    expect(item).toMatchObject({ id: 'proclamation-du-maire', name: 'Proclamation du maire', icon: '📜' });
    expect(item.description).toMatch(/Edda/);
    expect(quest.title).toBe('La voix du village');
    expect(quest.summary).toMatch(/contrats du jour/);
    expect(node.POTIONS['proclamation-du-maire']).toBeUndefined();
    expect(node.SELL['proclamation-du-maire']).toBeUndefined();
    for (const entries of Object.values(node.SHOPS)) {
      expect(entries.some((e) => e.item === 'proclamation-du-maire')).toBe(false);
    }
  });

  it('proposée par Aldric après la lame du village, rendue à Edda', () => {
    expect(quest).toMatchObject({
      giver: 'npc-maire', turnIn: 'npc-crieuse', minLevel: 1, requires: ['q-lame'],
      startItems: [{ id: 'proclamation-du-maire', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'proclamation-du-maire', count: 1 }],
      rewards: { xp: 15, gold: 8 },
    });
    expect(quest.zone).toBeUndefined();
    expect(quest.daily).toBeUndefined();
    expect(node.canAcceptQuest(quest, [], 1).ok).toBe(false);
    expect(node.questOffers('npc-maire', [], 1).map((q) => q.id)).not.toContain('q-proclamation-edda');
    expect(node.questOffers('npc-maire', before, 1).map((q) => q.id)).toContain('q-proclamation-edda');
    expect(node.questOffers('npc-crieuse', before, 1).map((q) => q.id)).not.toContain('q-proclamation-edda');
    const full = Array.from({ length: node.MAX_ACTIVE_QUESTS }, (_, i) => ({ id: `x${i}`, progress: [], acceptedAt: 0 }));
    expect(node.canAcceptQuest(quest, full, 1).ok).toBe(false);
  });

  it('livraison : l’objet est remis au départ, consommé au rendu, récompense créditée', () => {
    expect(quest.rewards).toEqual({ xp: 15, gold: 8 });
    const accepted = node.acceptQuest(before, quest, {}, 10);
    expect(node.countItem(accepted.items, 'proclamation-du-maire')).toBe(1);
    const state = accepted.quests.find((q) => q.id === 'q-proclamation-edda')!;
    expect(node.questReady(quest, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-crieuse', accepted.quests, accepted.items).map((q) => q.id)).toContain('q-proclamation-edda');
    expect(node.questTurnIns('npc-maire', accepted.quests, accepted.items).map((q) => q.id)).not.toContain('q-proclamation-edda');
    const turned = node.turnInQuest(accepted.quests, quest, accepted.items, 20);
    expect(node.countItem(turned.items, 'proclamation-du-maire')).toBe(0);
    expect(turned.quests.find((q) => q.id === 'q-proclamation-edda')!.completedAt).toBe(20);
    const rewarded = node.applyQuestRewards(quest, 1, 0, 0, turned.items);
    expect(rewarded.gold).toBe(8);
    expect(rewarded.xp).toBe(awardXp(1, 0, 15).xp);
    expect(cf.questById('q-proclamation-edda')).toEqual(quest);
    expect(cf.ITEMS['proclamation-du-maire']).toEqual(node.ITEMS['proclamation-du-maire']);
  });
});

describe('quête Des graines pour Sylvie : Mira → Sylvie après « La voix du village » (#374)', () => {
  const quest = node.questById('q-graines-sylvie')!;
  const before = [{ id: 'q-proclamation-edda', progress: [1], acceptedAt: 1, completedAt: 2 }];

  it('objet de quête lisible, ni soin ni vendable', () => {
    const item = node.itemById('sachet-de-graines')!;
    expect(item).toMatchObject({ id: 'sachet-de-graines', name: 'Sachet de graines' });
    expect(item.icon.length).toBeGreaterThan(0);
    expect(item.description).toMatch(/Sylvie/);
    expect(quest.title).toBe('Des graines pour Sylvie');
    expect(quest.summary).toMatch(/Sylvie/);
    expect(node.POTIONS['sachet-de-graines']).toBeUndefined();
    expect(node.SELL['sachet-de-graines']).toBeUndefined();
    for (const entries of Object.values(node.SHOPS)) {
      expect(entries.some((e) => e.item === 'sachet-de-graines')).toBe(false);
    }
  });

  it('proposée par Mira après « La voix du village », rendue à Sylvie', () => {
    expect(quest).toMatchObject({
      giver: 'npc-marchande', turnIn: 'npc-jardiniere', minLevel: 1, requires: ['q-proclamation-edda'],
      startItems: [{ id: 'sachet-de-graines', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'sachet-de-graines', count: 1 }],
      rewards: { xp: 15, gold: 8 },
    });
    expect(quest.zone).toBeUndefined();
    expect(quest.daily).toBeUndefined();
    expect(node.canAcceptQuest(quest, [], 1).ok).toBe(false);
    expect(node.questOffers('npc-marchande', [], 1).map((q) => q.id)).not.toContain('q-graines-sylvie');
    expect(node.questOffers('npc-marchande', before, 1).map((q) => q.id)).toContain('q-graines-sylvie');
    expect(node.questOffers('npc-jardiniere', before, 1).map((q) => q.id)).not.toContain('q-graines-sylvie');
    const full = Array.from({ length: node.MAX_ACTIVE_QUESTS }, (_, i) => ({ id: `x${i}`, progress: [], acceptedAt: 0 }));
    expect(node.canAcceptQuest(quest, full, 1).ok).toBe(false);
  });

  it('livraison : le sachet est remis au départ, consommé au rendu, récompense créditée', () => {
    const accepted = node.acceptQuest(before, quest, {}, 10);
    expect(accepted.items).toEqual({ 'sachet-de-graines': 1 });
    const state = accepted.quests.find((q) => q.id === 'q-graines-sylvie')!;
    expect(node.objectiveProgress(quest, state, accepted.items)).toEqual([1]);
    expect(node.questReady(quest, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-jardiniere', accepted.quests, accepted.items).map((q) => q.id)).toContain('q-graines-sylvie');
    expect(node.questTurnIns('npc-marchande', accepted.quests, accepted.items).map((q) => q.id)).not.toContain('q-graines-sylvie');
    const turned = node.turnInQuest(accepted.quests, quest, accepted.items, 20);
    expect(node.countItem(turned.items, 'sachet-de-graines')).toBe(0);
    expect(turned.quests.find((q) => q.id === 'q-graines-sylvie')!.completedAt).toBe(20);
    const rewarded = node.applyQuestRewards(quest, 1, 0, 0, turned.items);
    expect(rewarded.gold).toBe(8);
    expect(rewarded.xp).toBe(awardXp(1, 0, 15).xp);
    expect(cf.questById('q-graines-sylvie')).toEqual(quest);
    expect(cf.ITEMS['sachet-de-graines']).toEqual(node.ITEMS['sachet-de-graines']);
  });
});

describe('quête Avis pour la lisière : Edda → Perrin après « La voix du village » (#291)', () => {
  const quest = node.questById('q-avis-perrin')!;
  const proclamationDone = [{ id: 'q-proclamation-edda', progress: [1], acceptedAt: 1, completedAt: 2 }];

  it('objet de quête lisible, ni soin ni vendable', () => {
    const item = node.ITEMS['avis-d-edda'];
    expect(item).toMatchObject({ id: 'avis-d-edda', name: "Avis d'Edda", icon: '📣' });
    expect(item.description).toMatch(/Lisière/);
    expect(node.POTIONS['avis-d-edda']).toBeUndefined();
    expect(node.SELL['avis-d-edda']).toBeUndefined();
    for (const entries of Object.values(node.SHOPS)) {
      expect(entries.some((e) => e.item === 'avis-d-edda')).toBe(false);
    }
  });

  it('proposée par Edda après « La voix du village » au niveau 2, rendue à Perrin seulement', () => {
    expect(quest).toMatchObject({
      title: 'Avis pour la lisière',
      giver: 'npc-crieuse', turnIn: 'npc-eclaireur', requires: ['q-proclamation-edda'], minLevel: 2,
      startItems: [{ id: 'avis-d-edda', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'avis-d-edda', count: 1, label: "Remettre l'avis à Perrin" }],
      rewards: { xp: 40, gold: 10 },
    });
    expect(quest.zone).toBeUndefined();
    expect(quest.daily).toBeUndefined();
    expect(node.questOffers('npc-crieuse', [], 2).map((q) => q.id)).not.toContain('q-avis-perrin');
    expect(node.questOffers('npc-crieuse', proclamationDone, 1).map((q) => q.id)).not.toContain('q-avis-perrin');
    expect(node.questOffers('npc-crieuse', proclamationDone, 2).map((q) => q.id)).toContain('q-avis-perrin');
    expect(node.questOffers('npc-maire', proclamationDone, 2).map((q) => q.id)).not.toContain('q-avis-perrin');
  });

  it('livraison : 1 avis remis à l’acceptation, consommé à Perrin, récompense créditée', () => {
    expect(quest.rewards.xp).toBe(Math.round(0.1 * questScale(2)));
    const accepted = node.acceptQuest(proclamationDone, quest, {}, 10);
    expect(node.countItem(accepted.items, 'avis-d-edda')).toBe(1);
    const state = accepted.quests.find((q) => q.id === 'q-avis-perrin')!;
    expect(node.questReady(quest, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-eclaireur', accepted.quests, accepted.items).map((q) => q.id)).toContain('q-avis-perrin');
    for (const npc of ['npc-crieuse', 'npc-maire', 'npc-marchande']) {
      expect(node.questTurnIns(npc, accepted.quests, accepted.items).map((q) => q.id)).not.toContain('q-avis-perrin');
    }
    const turned = node.turnInQuest(accepted.quests, quest, accepted.items, 20);
    expect(node.countItem(turned.items, 'avis-d-edda')).toBe(0);
    expect(turned.quests.find((q) => q.id === 'q-avis-perrin')!.completedAt).toBe(20);
    const rewarded = node.applyQuestRewards(quest, 2, 0, 0, turned.items);
    expect(rewarded.gold).toBe(10);
    expect(rewarded.xp).toBe(awardXp(2, 0, 40).xp);
    expect(cf.questById('q-avis-perrin')).toEqual(quest);
    expect(cf.ITEMS['avis-d-edda']).toEqual(node.ITEMS['avis-d-edda']);
  });
});

describe('quête Un bon pour la forge : Aldric → Bruni après le rapport de Rowan (#297)', () => {
  const quest = node.questById('q-bon-bruni')!;
  const prerequisitesDone = [{ id: 'q-rapport-rowan', progress: [1], acceptedAt: 3, completedAt: 4 }];

  it('objet de quête lisible, ni soin ni vendable', () => {
    const item = node.itemById('bon-de-commande')!;
    expect(item).toMatchObject({ id: 'bon-de-commande', name: 'Bon de commande' });
    expect(item.icon.length).toBeGreaterThan(0);
    expect(item.description).toMatch(/Bruni/);
    expect(quest.title).toBe('Un bon pour la forge');
    expect(node.POTIONS['bon-de-commande']).toBeUndefined();
    expect(node.SELL['bon-de-commande']).toBeUndefined();
    for (const entries of Object.values(node.SHOPS)) {
      expect(entries.some((e) => e.item === 'bon-de-commande')).toBe(false);
    }
  });

  it('proposée par Aldric après le rapport de Rowan, rendue à Bruni', () => {
    expect(quest).toMatchObject({
      giver: 'npc-maire', turnIn: 'npc-forgeron', minLevel: 1, requires: ['q-rapport-rowan'],
      startItems: [{ id: 'bon-de-commande', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'bon-de-commande', count: 1 }],
      rewards: { xp: 40, gold: 8 },
    });
    expect(quest.zone).toBeUndefined();
    expect(quest.daily).toBeUndefined();
    expect(node.canAcceptQuest(quest, [], 1).ok).toBe(false);
    expect(node.questOffers('npc-maire', [], 1).map((q) => q.id)).not.toContain('q-bon-bruni');
    expect(node.questOffers('npc-maire', prerequisitesDone, 1).map((q) => q.id)).toContain('q-bon-bruni');
    expect(node.questOffers('npc-forgeron', prerequisitesDone, 1).map((q) => q.id)).not.toContain('q-bon-bruni');
    const full = Array.from({ length: node.MAX_ACTIVE_QUESTS }, (_, i) => ({ id: `x${i}`, progress: [], acceptedAt: 0 }));
    expect(node.canAcceptQuest(quest, full, 1).ok).toBe(false);
  });

  it('livraison : l’objet est remis au départ, consommé au rendu, récompense créditée', () => {
    expect(quest.rewards).toEqual({ xp: 40, gold: 8 });
    const accepted = node.acceptQuest(prerequisitesDone, quest, {}, 10);
    expect(node.countItem(accepted.items, 'bon-de-commande')).toBe(1);
    const state = accepted.quests.find((q) => q.id === 'q-bon-bruni')!;
    expect(node.questReady(quest, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-forgeron', accepted.quests, accepted.items).map((q) => q.id)).toContain('q-bon-bruni');
    expect(node.questTurnIns('npc-maire', accepted.quests, accepted.items).map((q) => q.id)).not.toContain('q-bon-bruni');
    const turned = node.turnInQuest(accepted.quests, quest, accepted.items, 20);
    expect(node.countItem(turned.items, 'bon-de-commande')).toBe(0);
    expect(turned.quests.find((q) => q.id === 'q-bon-bruni')!.completedAt).toBe(20);
    const rewarded = node.applyQuestRewards(quest, 1, 0, 0, turned.items);
    expect(rewarded.gold).toBe(8);
    expect(rewarded.xp).toBe(awardXp(1, 0, 40).xp);
    expect(cf.questById('q-bon-bruni')).toEqual(quest);
    expect(cf.ITEMS['bon-de-commande']).toEqual(node.ITEMS['bon-de-commande']);
  });
});

describe('quête Une commande de pointes pour Bruni : Cael → Bruni après « Des plumes pour les flèches » (#329)', () => {
  const quest = node.questById('q-commande-cael')!;
  const plumesDone = [{ id: 'q-plumes', progress: [6], acceptedAt: 1, completedAt: 2 }];

  it('objet de quête lisible, ni soin ni vendable', () => {
    const item = node.itemById('commande-de-cael')!;
    expect(item).toMatchObject({ id: 'commande-de-cael', name: 'Commande de Cael' });
    expect(item.icon.length).toBeGreaterThan(0);
    expect(item.description).toMatch(/Bruni/);
    expect(item.description).toMatch(/pointes/);
    expect(node.POTIONS['commande-de-cael']).toBeUndefined();
    expect(node.SELL['commande-de-cael']).toBeUndefined();
    for (const entries of Object.values(node.SHOPS)) {
      expect(entries.some((e) => e.item === 'commande-de-cael')).toBe(false);
    }
  });

  it('proposée par Cael après « Des plumes pour les flèches » au niveau 8, rendue à Bruni', () => {
    expect(quest).toMatchObject({
      title: 'Une commande de pointes pour Bruni',
      giver: 'npc-guetteur', turnIn: 'npc-forgeron', zone: 'falaises', minLevel: 8, requires: ['q-plumes'],
      startItems: [{ id: 'commande-de-cael', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'commande-de-cael', count: 1, label: 'Remettre la commande à Bruni' }],
      rewards: { xp: 640, gold: 30, items: [{ id: 'potion-soin', count: 1 }] },
    });
    expect(quest.daily).toBeUndefined();
    expect(node.questOffers('npc-guetteur', [], 8).map((q) => q.id)).not.toContain('q-commande-cael');
    expect(node.questOffers('npc-guetteur', plumesDone, 7).map((q) => q.id)).not.toContain('q-commande-cael');
    expect(node.questOffers('npc-guetteur', plumesDone, 8).map((q) => q.id)).toContain('q-commande-cael');
    expect(node.questOffers('npc-forgeron', plumesDone, 8).map((q) => q.id)).not.toContain('q-commande-cael');
    const full = Array.from({ length: node.MAX_ACTIVE_QUESTS }, (_, i) => ({ id: `x${i}`, progress: [], acceptedAt: 0 }));
    expect(node.canAcceptQuest(quest, full, 8).ok).toBe(false);
  });

  it('livraison : commande remise au départ, consommée à Bruni, récompense créditée', () => {
    expect(quest.rewards.xp).toBe(Math.round(0.1 * questScale(8)));
    const accepted = node.acceptQuest(plumesDone, quest, {}, 10);
    expect(node.countItem(accepted.items, 'commande-de-cael')).toBe(1);
    const state = accepted.quests.find((q) => q.id === 'q-commande-cael')!;
    expect(node.questReady(quest, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-forgeron', accepted.quests, accepted.items).map((q) => q.id)).toContain('q-commande-cael');
    expect(node.questTurnIns('npc-guetteur', accepted.quests, accepted.items).map((q) => q.id)).not.toContain('q-commande-cael');
    const turned = node.turnInQuest(accepted.quests, quest, accepted.items, 20);
    expect(node.countItem(turned.items, 'commande-de-cael')).toBe(0);
    expect(turned.quests.find((q) => q.id === 'q-commande-cael')!.completedAt).toBe(20);
    const rewarded = node.applyQuestRewards(quest, 8, 0, 0, turned.items);
    expect(rewarded.gold).toBe(30);
    expect(node.countItem(rewarded.items, 'potion-soin')).toBe(1);
    expect(rewarded.xp).toBe(awardXp(8, 0, 640).xp);
    expect(cf.questById('q-commande-cael')).toEqual(quest);
    expect(cf.ITEMS['commande-de-cael']).toEqual(node.ITEMS['commande-de-cael']);
  });
});

describe('quête Un couteau pour Rowan : Bruni → Rowan après « Un bon pour la forge » (#311)', () => {
  const quest = node.questById('q-couteau-rowan')!;
  const prerequisitesDone = [{ id: 'q-bon-bruni', progress: [1], acceptedAt: 1, completedAt: 2 }];

  it('objet de quête lisible, ni soin ni vendable, quête déclarée après « Un bon pour la forge »', () => {
    const item = node.itemById('couteau-aiguise')!;
    expect(item).toMatchObject({ id: 'couteau-aiguise', name: 'Couteau aiguisé' });
    expect(item.icon.length).toBeGreaterThan(0);
    expect(item.description).toMatch(/Rowan/);
    expect(node.POTIONS['couteau-aiguise']).toBeUndefined();
    expect(node.SELL['couteau-aiguise']).toBeUndefined();
    for (const entries of Object.values(node.SHOPS)) {
      expect(entries.some((e) => e.item === 'couteau-aiguise')).toBe(false);
    }
    const ids = node.QUESTS.map((q) => q.id);
    expect(ids.indexOf('q-couteau-rowan')).toBe(ids.indexOf('q-bon-bruni') + 1);
  });

  it('proposée par Bruni après « Un bon pour la forge », rendue à Rowan, barème de livraison standard', () => {
    expect(quest).toMatchObject({
      title: 'Un couteau pour Rowan',
      giver: 'npc-forgeron', turnIn: 'npc-chasseur', minLevel: 1, requires: ['q-bon-bruni'],
      startItems: [{ id: 'couteau-aiguise', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'couteau-aiguise', count: 1 }],
      rewards: { xp: 40, gold: 8 },
    });
    expect(quest.zone).toBeUndefined();
    expect(quest.daily).toBeUndefined();
    expect(node.canAcceptQuest(quest, [], 1).ok).toBe(false);
    expect(node.questOffers('npc-forgeron', [], 1).map((q) => q.id)).not.toContain('q-couteau-rowan');
    expect(node.questOffers('npc-forgeron', prerequisitesDone, 1).map((q) => q.id)).toContain('q-couteau-rowan');
    expect(node.questOffers('npc-chasseur', prerequisitesDone, 1).map((q) => q.id)).not.toContain('q-couteau-rowan');
  });

  it('livraison : l’objet est remis au départ, consommé au rendu, récompense créditée', () => {
    const accepted = node.acceptQuest(prerequisitesDone, quest, {}, 10);
    expect(node.countItem(accepted.items, 'couteau-aiguise')).toBe(1);
    const state = accepted.quests.find((q) => q.id === 'q-couteau-rowan')!;
    expect(node.questReady(quest, state, accepted.items)).toBe(true);
    expect(node.questTurnIns('npc-chasseur', accepted.quests, accepted.items).map((q) => q.id)).toContain('q-couteau-rowan');
    expect(node.questTurnIns('npc-forgeron', accepted.quests, accepted.items).map((q) => q.id)).not.toContain('q-couteau-rowan');
    const turned = node.turnInQuest(accepted.quests, quest, accepted.items, 20);
    expect(node.countItem(turned.items, 'couteau-aiguise')).toBe(0);
    expect(turned.quests.find((q) => q.id === 'q-couteau-rowan')!.completedAt).toBe(20);
    const rewarded = node.applyQuestRewards(quest, 1, 0, 0, turned.items);
    expect(rewarded.gold).toBe(8);
    expect(rewarded.xp).toBe(awardXp(1, 0, 40).xp);
    expect(cf.questById('q-couteau-rowan')).toEqual(quest);
    expect(cf.ITEMS['couteau-aiguise']).toEqual(node.ITEMS['couteau-aiguise']);
  });
});

describe('combat à plusieurs : partage par contribution', () => {
  const rng = (v: number) => () => v;

  it('bonus de groupe (+10 % par contributeur, +30 % au plus) et part minimale (10 %, 0,5 / n en foule)', () => {
    expect([1, 2, 3, 4, 5, 20].map(groupXpBonus)).toEqual([1, 1.1, 1.2, 1.3, 1.3, 1.3]);
    expect([1, 2, 5, 10, 20].map(minShare)).toEqual([0.1, 0.1, 0.1, 0.05, 0.025]);
  });

  it('seul : toute l’XP, tout l’or, le butin, sans tirage', () => {
    let draws = 0;
    expect(killShares({ p1: 120 }, 3, () => { draws += 1; return 0.5; })).toEqual([{ id: 'p1', xp: 1, gold: 3, loot: true }]);
    expect(draws).toBe(0);
    expect(killShares({}, 3, rng(0.5))).toEqual([]);
    expect(killShares({ p1: 0 }, 3, rng(0.5))).toEqual([]);
  });

  it('à deux : XP à la part des dégâts × 1,10, or au prorata sans en créer, butin à un seul', () => {
    const shares = killShares({ p1: 90, p2: 30 }, 7, rng(0.8));
    expect(shares).toEqual([
      { id: 'p1', xp: 0.75 * 1.1, gold: 5, loot: false },
      { id: 'p2', xp: 0.25 * 1.1, gold: 2, loot: true }, // tirage 0,8 × 120 = 96 > 90 : le second
    ]);
    expect(killShares({ p1: 90, p2: 30 }, 7, rng(0.1)).map((s) => s.loot)).toEqual([true, false]);
    for (const gold of [0, 1, 2, 7, 13, 66]) {
      const split = killShares({ a: 50, b: 30, c: 20, d: 17 }, gold, rng(0.3));
      expect(split.reduce((n, s) => n + s.gold, 0), `or ${gold}`).toBe(gold);
      expect(split.filter((s) => s.loot).length).toBe(1);
      expect(split.every((s) => Number.isInteger(s.gold) && s.gold >= 0)).toBe(true);
    }
  });

  it('un coup isolé ne rapporte rien ; à vingt sur un monstre, personne n’est exclu', () => {
    // 5 % des dégâts à deux : sous les 10 %, donc rien, et le bonus de groupe ne compte pas le passager.
    expect(killShares({ p1: 114, p2: 6 }, 4, rng(0.99))).toEqual([{ id: 'p1', xp: 1, gold: 4, loot: true }]);
    const crowd = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`p${i}`, 5]));
    const split = killShares(crowd, 40, rng(0.5));
    expect(split.length).toBe(20);
    expect(split.every((s) => Math.abs(s.xp - 0.05 * 1.3) < 1e-12 && s.gold === 2)).toBe(true);
    expect(cfCombat.killShares({ p1: 90, p2: 30 }, 7, rng(0.8))).toEqual(killShares({ p1: 90, p2: 30 }, 7, rng(0.8)));
  });
});

describe('contrats du jour', () => {
  const ALL = node.ZONES.map((z) => z.id);
  const DAY = node.dayIndex(Date.UTC(2027, 0, 4, 12));
  const at = (h: number): number => Date.UTC(2027, 0, 4, h);

  it('réserve : trois genres par zone, dans QUESTS, donnés par Edda, récompenses croissantes', () => {
    expect(node.DAILY_QUESTS.length).toBe(3 * node.ZONES.length);
    for (const q of node.DAILY_QUESTS) {
      expect(node.questById(q.id), q.id).toBe(q);
      expect(q).toMatchObject({ daily: true, giver: 'npc-crieuse' });
      expect(q.objectives.length, q.id).toBe(1);
      expect(q.maxLevel!, q.id).toBeGreaterThanOrEqual(q.minLevel!);
      expect(q.rewards.xp % 5, q.id).toBe(0);
    }
    for (const z of node.ZONES) {
      expect(node.DAILY_QUESTS.filter((q) => q.zone === z.id).map((q) => q.objectives[0].kind), z.id).toEqual(['kill', 'collect', 'deliver']);
    }
    const hunts = node.DAILY_QUESTS.filter((q) => q.objectives[0].kind === 'kill').map((q) => q.rewards);
    expect(hunts.map((r) => r.xp)).toEqual([115, 320, 625, 1035, 1550, 2510, 2880]); // 8 % du niveau de la zone
    expect(hunts.map((r) => r.gold)).toEqual([28, 40, 52, 64, 76, 94, 100]);
    expect(cf.DAILY_QUESTS).toEqual(node.DAILY_QUESTS);
  });

  it('trois offres à tout niveau de 3 à 16, une par genre, toujours dans la tranche et dans une zone ouverte', () => {
    for (const level of [1, 2]) expect(node.dailyOffers(level, DAY, ALL, [])).toEqual([]); // les premiers pas d'abord
    for (let level = 3; level <= 16; level += 1) {
      for (let d = DAY; d < DAY + 7; d += 1) {
        const offers = node.dailyOffers(level, d, ALL, []);
        expect(offers.map((q) => q.objectives[0].kind), `niveau ${level}`).toEqual(['kill', 'collect', 'deliver']);
        for (const q of offers) expect(q.minLevel! <= level && level <= q.maxLevel!, `${q.id} au niveau ${level}`).toBe(true);
        expect(cf.dailyOffers(level, d, ALL, []).map((q) => q.id)).toEqual(offers.map((q) => q.id));
      }
    }
    // Zone de la tranche pas encore déverrouillée : jamais proposée (contrat infaisable).
    expect(node.dailyOffers(5, DAY, ['lisiere'], [])).toEqual([]);
    expect(node.dailyOffers(4, DAY, ['lisiere'], []).map((q) => q.zone)).toEqual(['lisiere', 'lisiere', 'lisiere']);
    // La rotation change l'offre d'un jour à l'autre quand la tranche couvre deux zones.
    expect(node.dailyOffers(4, DAY, ALL, []).map((q) => q.id)).not.toEqual(node.dailyOffers(4, DAY + 1, ALL, []).map((q) => q.id));
  });

  it('un genre par jour : pris ou terminé aujourd’hui, il n’est plus proposé, même après un changement de tranche', () => {
    const taken: node.QuestState[] = [{ id: 'daily-chasse-lisiere', progress: [3], acceptedAt: at(10) }];
    expect(node.dailyOffers(3, DAY, ['lisiere'], taken).map((q) => q.id)).toEqual(['daily-recolte-lisiere', 'daily-pli-lisiere']);
    expect(node.dailyOffers(5, DAY, ALL, taken).map((q) => q.objectives[0].kind)).toEqual(['collect', 'deliver']);
    const done = [{ ...taken[0], completedAt: at(11) }];
    expect(node.dailyOffers(3, DAY, ['lisiere'], done).map((q) => q.id)).toEqual(['daily-recolte-lisiere', 'daily-pli-lisiere']);
    // Le lendemain, le contrat de la veille ne bloque plus rien.
    expect(node.dailyOffers(3, DAY + 1, ['lisiere'], taken).length).toBe(3);
    // canAcceptQuest : un contrat ne s'accepte que s'il figure dans l'offre fournie.
    const def = node.questById('daily-chasse-lisiere')!;
    expect(node.canAcceptQuest(def, [], 3)).toEqual({ ok: false, reason: 'Ce contrat n’est pas proposé aujourd’hui.' });
    expect(node.canAcceptQuest(def, [], 3, node.dailyOffers(3, DAY, ['lisiere'], []))).toEqual({ ok: true });
    expect(node.canAcceptQuest(def, done, 3, node.dailyOffers(3, DAY, ['lisiere'], done)).reason).toBe('Quête déjà terminée.');
    expect(node.questOffers('npc-crieuse', [], 3)).toEqual([]);
  });

  it('bascule à minuit UTC, en millisecondes', () => {
    expect(node.dayIndex(Date.UTC(2027, 0, 4, 23, 59, 59, 999)) + 1).toBe(node.dayIndex(Date.UTC(2027, 0, 5, 0, 0, 0)));
    expect(node.dayIndex(at(0))).toBe(node.dayIndex(at(23)));
    expect(node.DAY_MS).toBe(24 * 3600 * 1000);
  });

  it('purge : même jour, rien ne change ; lendemain, contrats et pli retirés, quêtes ordinaires intactes', () => {
    const quests: node.QuestState[] = [
      { id: 'daily-chasse-lisiere', progress: [3], acceptedAt: at(10) },
      { id: 'daily-pli-lisiere', progress: [0], acceptedAt: at(10) },
      { id: 'q-sangliers', progress: [1], acceptedAt: at(10) },
    ];
    const items = { 'pli-scelle': 1, 'croc-de-loup': 2 };
    expect(node.purgeDailies(quests, items, DAY)).toEqual({ quests, items });
    expect(node.purgeDailies(quests, items, DAY + 1)).toEqual({ quests: [quests[2]], items: { 'croc-de-loup': 2 } });
    // Pli déjà remis : le contrat terminé part, rien d'autre n'est retiré du sac.
    const delivered = [{ ...quests[1], completedAt: at(11) }];
    expect(node.purgeDailies(delivered, { 'croc-de-loup': 2 }, DAY + 1)).toEqual({ quests: [], items: { 'croc-de-loup': 2 } });
    expect(quests.length).toBe(3); // entrées non modifiées
    expect(items).toEqual({ 'pli-scelle': 1, 'croc-de-loup': 2 });
    expect(cf.purgeDailies(quests, items, DAY + 1)).toEqual(node.purgeDailies(quests, items, DAY + 1));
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

  it('pierre de rappel : en vente chez les trois marchands et règles de refus pures', () => {
    for (const npc of ['npc-marchande', 'npc-passeuse', 'npc-veilleur']) {
      const entry = node.shopFor(npc).find((e) => e.item === node.RECALL_ITEM);
      expect(entry, npc).toBeDefined();
      expect(entry!.price).toBeGreaterThan(node.SELL[node.RECALL_ITEM]);
      const bought = node.buyItem(npc, node.RECALL_ITEM, entry!.price, {});
      expect(bought.ok).toBe(true);
      expect(node.countItem(bought.items, node.RECALL_ITEM)).toBe(1);
    }
    const base = { hasItem: true, dead: false, x: 0, z: 40, now: 10_000, lastCombatAt: 0 };
    expect(node.recallRefusal({ ...base, hasItem: false })).toBe('Aucune pierre de rappel.');
    expect(node.recallRefusal({ ...base, dead: true })).toBe('Impossible en étant mort.');
    expect(node.recallRefusal({ ...base, x: 0, z: 0 })).toBe('Tu es déjà au village.');
    expect(node.recallRefusal({ ...base, lastCombatAt: 8_000 })).toBe('Combat récent : retour impossible (3 s).');
    expect(node.recallRefusal(base)).toBeNull();
  });

  it('Halvard tient le dépôt marchand des Crêtes : mêmes entrées, achat et revente, parité Node / Cloudflare', () => {
    const expected = [
      { item: 'potion-soin', price: 12 },
      { item: 'potion-majeure', price: 40 },
      { item: 'pierre-rappel', price: 30 },
    ];
    expect(node.shopFor('npc-veilleur')).toEqual(expected);
    expect(node.shopFor('npc-veilleur')).toEqual(node.shopFor('npc-marchande'));
    expect(node.shopFor('npc-veilleur')).toEqual(node.shopFor('npc-passeuse'));
    expect(cf.shopFor('npc-veilleur')).toEqual(expected);
    expect(cf.SHOPS['npc-veilleur']).toEqual(node.SHOPS['npc-veilleur']);
    for (const npc of ['npc-maire', 'npc-forgeron', 'npc-inconnu']) expect(node.shopFor(npc)).toEqual([]);
    // Achat près d'Halvard via la règle existante, remise de réputation d'Edda comprise.
    expect(node.buyItem('npc-veilleur', 'potion-soin', 12, {})).toEqual({ ok: true, gold: 0, items: { 'potion-soin': 1 } });
    expect(node.buyItem('npc-veilleur', 'potion-majeure', 40, {})).toEqual({ ok: true, gold: 0, items: { 'potion-majeure': 1 } });
    expect(node.buyItem('npc-veilleur', 'pierre-rappel', 30, {})).toEqual({ ok: true, gold: 0, items: { 'pierre-rappel': 1 } });
    expect(node.buyPrice(node.shopFor('npc-veilleur')[0], 25)).toBe(11);
    expect(node.buyPrice(node.shopFor('npc-veilleur')[1], 25)).toBe(36);
    expect(node.buyPrice(node.shopFor('npc-veilleur')[2], 25)).toBe(30);
    expect(node.buyItem('npc-veilleur', 'potion-soin', 11, {}, 25)).toEqual({ ok: true, gold: 0, items: { 'potion-soin': 1 } });
    expect(cf.buyItem('npc-veilleur', 'potion-majeure', 36, {}, 25)).toEqual({ ok: true, gold: 0, items: { 'potion-majeure': 1 } });
    // Revente au même barème que Maëlle, sans modifier SELL.
    expect(node.sellItem('npc-veilleur', 'fourrure-de-givre', 2, 10, { 'fourrure-de-givre': 3 })).toEqual({
      ok: true, gold: 18, items: { 'fourrure-de-givre': 1 }, sold: 2,
    });
    expect(cf.sellItem('npc-veilleur', 'bois-de-cerf', 1, 0, { 'bois-de-cerf': 1 })).toEqual({
      ok: true, gold: 4, items: {}, sold: 1,
    });
    expect(node.sellItem('npc-maire', 'croc-de-loup', 1, 0, { 'croc-de-loup': 1 }).ok).toBe(false);
  });

  it('waypoints : centre de zone et règles de refus pures (Node / Cloudflare identiques)', () => {
    const lisiere = node.ZONES.find((z) => z.id === 'lisiere')!;
    const c = node.zoneCenter(lisiere);
    const n = lisiere.poly.length;
    expect(c.x).toBeCloseTo(lisiere.poly.reduce((a, p) => a + p[0], 0) / n, 9);
    expect(c.z).toBeCloseTo(lisiere.poly.reduce((a, p) => a + p[1], 0) / n, 9);
    expect(cf.zoneCenter(lisiere)).toEqual(c);
    const base = { zone: lisiere, dead: false, progress: 1, now: 10_000, readyAt: 0 };
    expect(node.waypointRefusal({ ...base, zone: null })).toBe('Zone inconnue.');
    expect(node.waypointRefusal({ ...base, dead: true })).toBe('Impossible en étant mort.');
    expect(node.waypointRefusal({ ...base, progress: 0.49 })).toBe('Waypoint verrouillé : explore Lisière de Clairière à 50 %.');
    expect(node.waypointRefusal({ ...base, progress: 0.5 })).toBeNull(); // seuil exact : ouvert
    expect(node.waypointRefusal({ ...base, now: 11_000, readyAt: 12_000 })).toBe('Téléportation recharge dans 1 s.');
    expect(node.waypointRefusal(base)).toBeNull();
    expect(cf.waypointRefusal(base)).toBeNull();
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
    expect(cfCombat.maxHpForLevel(7)).toBe(nodeMaxHp(7));
  });

  it('revente : prix de rachat, quantité bornée, marchand obligatoire, entrées hostiles refusées', () => {
    const items = { 'croc-de-loup': 5, 'lettre-du-maire': 1 };
    expect(node.sellItem('npc-marchande', 'croc-de-loup', 2, 10, items)).toMatchObject({ ok: true, gold: 12, sold: 2, items: { 'croc-de-loup': 3, 'lettre-du-maire': 1 } });
    expect(node.sellItem('npc-marchande', 'croc-de-loup', undefined, 10, items)).toMatchObject({ ok: true, gold: 11, sold: 1 });
    const all = node.sellItem('npc-marchande', 'croc-de-loup', 999, 10, items);
    expect(all).toMatchObject({ ok: true, gold: 15, sold: 5 });
    expect(all.items).toEqual({ 'lettre-du-maire': 1 });
    for (const [npc, item, count] of [
      ['npc-maire', 'croc-de-loup', 1], ['npc-inconnu', 'croc-de-loup', 1], ['__proto__', 'croc-de-loup', 1],
      ['npc-marchande', 'lettre-du-maire', 1], ['npc-marchande', 'inconnu', 1], ['npc-marchande', 'toString', 1],
      ['npc-marchande', 'potion-soin', 1], ['npc-marchande', 'croc-de-loup', 0], ['npc-marchande', 'croc-de-loup', -3],
      ['npc-marchande', 'croc-de-loup', 0.9], ['npc-marchande', 'croc-de-loup', Infinity], ['npc-marchande', 'croc-de-loup', '2'],
    ] as const) {
      const r = node.sellItem(npc, item, count, 10, items);
      expect(r, `${npc} ${item} ${count}`).toMatchObject({ ok: false, gold: 10, sold: 0, items });
      expect(r.reason).toBeTruthy();
    }
  });

  it('pas de boucle à or : tout prix de rachat est sous le prix d’achat, les objets de quête sont invendables', () => {
    for (const [id, price] of Object.entries(node.SELL)) {
      expect(node.ITEMS[id], id).toBeDefined();
      expect(price, id).toBeGreaterThan(0);
      expect(Number.isInteger(price), id).toBe(true);
    }
    for (const entries of Object.values(node.SHOPS)) {
      for (const e of entries) expect(node.SELL[e.item] ?? 0, e.item).toBeLessThan(e.price);
    }
    const questItems = node.QUESTS.flatMap((q) => [...(q.startItems ?? []), ...q.objectives.filter((o) => o.kind === 'deliver').map((o) => ({ id: o.target }))]);
    for (const it of questItems) expect(node.SELL[it.id], it.id).toBeUndefined();
    expect(cf.SELL).toEqual(node.SELL);
  });

  it('équipement : paliers ordonnés, matériaux connus et lâchés par des monstres du niveau du palier', () => {
    expect(node.npcById(node.GEAR_NPC)).toBeDefined();
    expect(cf.GEAR).toEqual(node.GEAR);
    for (const slot of ['weapon', 'armor'] as const) {
      const tiers = node.GEAR[slot];
      expect(tiers.length, slot).toBeLessThan(ARMOR_HP.length);
      tiers.forEach((g, i) => {
        expect(g.tier, g.name).toBe(i + 1);
        expect(g.bonus, g.name).toBe(slot === 'weapon' ? WEAPON_BONUS[g.tier] : ARMOR_HP[g.tier]);
        if (i > 0) {
          expect(g.minLevel, g.name).toBeGreaterThan(tiers[i - 1].minLevel);
          expect(g.gold, g.name).toBeGreaterThan(tiers[i - 1].gold);
          expect(g.bonus, g.name).toBeGreaterThan(tiers[i - 1].bonus);
        }
        for (const m of g.mats) {
          expect(node.ITEMS[m.id], `${g.name} : ${m.id}`).toBeDefined();
          expect(m.count).toBeGreaterThan(0);
          // Le matériau tombe d'un monstre que le joueur peut affronter à ce palier.
          const droppers = Object.values(mobs.MOB_TYPES).filter((t) => t.drops.some((d) => d.item === m.id));
          expect(droppers.some((t) => t.level <= g.minLevel + 1), `${g.name} : ${m.id}`).toBe(true);
        }
      });
    }
    expect(node.nextGear('weapon', 0)?.name).toBe('Épieu à défenses');
    expect(node.nextGear('armor', node.GEAR.armor.length)).toBeNull();
  });

  it('upgradeGear : niveau, or, matériaux ; consomme exactement le prix ; refus sans effet', () => {
    const gear = { weapon: 0, armor: 0 };
    const items = { 'defense-sanglier': 8, 'croc-de-loup': 20 };
    const ok = node.upgradeGear('armor', gear, 2, 50, items);
    expect(ok).toMatchObject({ ok: true, gear: { weapon: 0, armor: 1 }, gold: 10, items: { 'defense-sanglier': 2, 'croc-de-loup': 20 } });
    expect(gear).toEqual({ weapon: 0, armor: 0 }); // entrées non modifiées
    expect(items).toEqual({ 'defense-sanglier': 8, 'croc-de-loup': 20 });
    expect(node.upgradeGear('armor', gear, 1, 50, items)).toEqual({ ok: false, reason: 'Niveau 2 requis.' });
    expect(node.upgradeGear('armor', gear, 2, 39, items)).toEqual({ ok: false, reason: 'Il te faut 40 or.' });
    expect(node.upgradeGear('armor', gear, 2, 50, { 'defense-sanglier': 5 })).toEqual({ ok: false, reason: 'Il te faut 6 × Défense de sanglier.' });
    expect(node.upgradeGear('weapon', { weapon: 1, armor: 0 }, 5, 219, items)).toEqual({ ok: false, reason: 'Il te faut 220 or.' });
    expect(node.upgradeGear('weapon', { weapon: 1, armor: 0 }, 5, 220, items)).toMatchObject({ ok: true, gear: { weapon: 2, armor: 0 }, gold: 0, items: { 'defense-sanglier': 8 } });
    expect(node.upgradeGear('weapon', { weapon: node.GEAR.weapon.length, armor: 0 }, 16, 1e6, items)).toEqual({ ok: false, reason: 'Équipement au maximum.' });
    for (const slot of [undefined, null, 'casque', '__proto__', 'constructor', 0]) {
      expect(node.upgradeGear(slot, gear, 16, 1e6, items), String(slot)).toEqual({ ok: false, reason: 'Équipement inconnu.' });
    }
  });

  it('bonus d’équipement et frais de réapparition (formules)', () => {
    expect(ARMOR_HP).toEqual([0, 20, 45, 75, 110, 150, 200]);
    expect(WEAPON_BONUS).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6]);
    expect(nodeMaxHp(5, 2)).toBe(180 + 45);
    expect(nodeMaxHp(5, 99)).toBe(180); // palier inconnu : aucun bonus, aucun NaN
    expect(rollHit('basic', 1, 2, 0.99).amount).toBe(10);
    expect(rollHit('basic', 1, 2, 0.99, 5).amount).toBe(15);
    expect(rollHit('skill', 1, 2, 0, 2)).toEqual({ amount: Math.round(22 * 1.2 * 1.6), crit: true });
    expect(rollHit('basic', 1, 2, 0.99, 99).amount).toBe(10);
    expect(cfCombat.rollHit('skill', 9, 9, 0.5, 3)).toEqual(rollHit('skill', 9, 9, 0.5, 3));
    expect([[0, 5], [9, 1], [99, 1], [100, 1], [150, 1], [5000, 3], [83_000, 16], [-50, 3]].map(([g, l]) => deathFee(g, l))).toEqual([0, 0, 9, 10, 10, 30, 160, 0]);
    expect(cfCombat.deathFee(5000, 3)).toBe(30);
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

describe('réputation d’Edda', () => {
  const DAY = node.dayIndex(Date.UTC(2027, 0, 4, 12));
  const at = (h: number): number => Date.UTC(2027, 0, 4, h);

  it('points : +1 par monstre, +5 par quête, +3 par contrat du jour, −1 par jour d’inactivité', () => {
    expect(node.REPUTATION_EDDA).toMatchObject({ kill: 1, quest: 5, daily: 3, inactivityDecayPerDay: 1 });
    expect(node.recordKill([], 'sanglier').reputation).toBe(1);
    expect(node.recordKill([], 'sanglier', 24).reputation).toBe(25);
    expect(node.recordKill([], 'sanglier', -5).reputation).toBe(1);
    const ordinary = node.questById('q-bienvenue')!;
    const accepted = node.acceptQuest([], ordinary, {}, 1);
    const turned = node.turnInQuest(accepted.quests, ordinary, accepted.items, 2, 10);
    expect(turned.reputation).toBe(15);
    const daily = node.questById('daily-chasse-lisiere')!;
    const acceptedDaily = node.acceptQuest([], daily, {}, 1);
    expect(node.turnInQuest(acceptedDaily.quests, daily, acceptedDaily.items, 2, 10).reputation).toBe(13);
    expect(node.applyReputationDecay(10, 3)).toBe(7);
    expect(node.applyReputationDecay(2, 5)).toBe(0);
    expect(node.applyReputationDecay(10, 0)).toBe(10);
    expect(node.applyReputationDecay(10, NaN)).toBe(10);
    expect(cf.recordKill([], 'sanglier', 24).reputation).toBe(25);
    expect(cf.applyReputationDecay(10, 3)).toBe(7);
  });

  it('paliers 25 / 50 / 100 / 200 : potions −10 %, Défi du jour, +5 % d’or, contrat exclusif et titre', () => {
    expect([0, 24, 25, 49, 50, 99, 100, 199, 200, 500].map((p) => node.reputationLevel(p))).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(node.reputationPotionDiscount(24)).toBe(0);
    expect(node.reputationPotionDiscount(25)).toBe(0.1);
    expect(node.reputationPotionDiscount(50)).toBe(0.1);
    expect(node.reputationTitle(199)).toBeUndefined();
    expect(node.reputationTitle(200)).toBe('Compagnon d’Edda');
    expect(node.reputationQuestGoldBonus(99)).toBe(0);
    expect(node.reputationQuestGoldBonus(100)).toBe(0.05);
    expect(node.REPUTATION_THRESHOLDS.map((t) => [t.level, t.points])).toEqual([[2, 25], [3, 50], [4, 100], [5, 200]]);
    expect(cf.reputationLevel(200)).toBe(5);
    expect(cf.reputationTitle(200)).toBe('Compagnon d’Edda');
  });

  it('potions : −10 % au palier 2 dans les trois boutiques, prix entier et refus sans or suffisant', () => {
    expect(node.buyPrice({ item: 'potion-soin', price: 12 }, 24)).toBe(12);
    expect(node.buyPrice({ item: 'potion-soin', price: 12 }, 25)).toBe(11);
    expect(node.buyPrice({ item: 'potion-majeure', price: 40 }, 25)).toBe(36);
    expect(node.buyPrice({ item: 'croc-de-loup', price: 10 }, 25)).toBe(10);
    for (const npc of ['npc-marchande', 'npc-passeuse', 'npc-veilleur']) {
      expect(node.buyItem(npc, 'potion-soin', 11, {}, 25)).toEqual({ ok: true, gold: 0, items: { 'potion-soin': 1 } });
      expect(node.buyItem(npc, 'potion-majeure', 35, {}, 25)).toEqual({ ok: false, gold: 35, items: {}, reason: 'Il te faut 36 or.' });
      expect(node.buyItem(npc, 'potion-soin', 11, {}, 24)).toEqual({ ok: false, gold: 11, items: {}, reason: 'Il te faut 12 or.' });
      expect(cf.buyItem(npc, 'potion-soin', 11, {}, 25)).toEqual({ ok: true, gold: 0, items: { 'potion-soin': 1 } });
    }
  });

  it('quêtes : +5 % d’or au palier 4, arrondi, appliqué au rendu', () => {
    const def = { ...node.questById('q-bienvenue')!, rewards: { xp: 40, gold: 100 } };
    expect(node.applyQuestRewards(def, 1, 0, 7, {}, 99).gold).toBe(107);
    expect(node.applyQuestRewards(def, 1, 0, 7, {}, 100).gold).toBe(112);
    expect(node.applyQuestRewards({ ...def, rewards: { xp: 40, gold: 8 } }, 1, 0, 0, {}, 100).gold).toBe(9);
    expect(cf.applyQuestRewards(def, 1, 0, 7, {}, 100).gold).toBe(112);
  });

  it('contrats bonus : Défi du jour à 50, exclusif à 200, sans bloquer les genres ordinaires', () => {
    const base = node.dailyOffers(3, DAY, ['lisiere'], []);
    expect(base.map((q) => q.id)).toEqual(['daily-chasse-lisiere', 'daily-recolte-lisiere', 'daily-pli-lisiere']);
    expect(node.dailyOffers(3, DAY, ['lisiere'], [], 49).map((q) => q.id)).toEqual(base.map((q) => q.id));
    expect(node.dailyOffers(2, DAY, ['lisiere'], [], 200)).toEqual([]); // la réputation ne dispense pas du niveau
    const tier3 = node.dailyOffers(3, DAY, ['lisiere'], [], 50);
    expect(tier3.map((q) => q.id)).toEqual([...base.map((q) => q.id), 'daily-defi-edda']);
    expect(node.dailyOffers(3, DAY, ['lisiere'], [], 199).map((q) => q.id)).toEqual(tier3.map((q) => q.id));
    const tier5 = node.dailyOffers(3, DAY, ['lisiere'], [], 200);
    expect(tier5.map((q) => q.id)).toEqual([...tier3.map((q) => q.id), 'daily-compagnon-edda']);
    expect(node.questById('daily-defi-edda')).toMatchObject({ title: 'Défi du jour', giver: 'npc-crieuse', daily: true });
    expect(node.questById('daily-compagnon-edda')).toMatchObject({ title: 'Compagnon d’Edda', giver: 'npc-crieuse', daily: true });
    expect(node.ALL_DAILY_QUESTS.length).toBe(node.DAILY_QUESTS.length + 2);
    expect(node.QUESTS.filter((q) => q.daily).length).toBe(node.ALL_DAILY_QUESTS.length);
    // Un bonus accepté aujourd'hui n'est plus proposé, mais ne ferme pas le contrat ordinaire du même genre.
    const taken = [{ id: 'daily-defi-edda', progress: [0], acceptedAt: at(10) }];
    const after = node.dailyOffers(3, DAY, ['lisiere'], taken, 200);
    expect(after.map((q) => q.id)).toContain('daily-chasse-lisiere');
    expect(after.map((q) => q.id)).toContain('daily-compagnon-edda');
    expect(after.map((q) => q.id)).not.toContain('daily-defi-edda');
    expect(after.length).toBe(4);
    // Le lendemain, le bonus redevient disponible.
    const yesterday = [{ id: 'daily-defi-edda', progress: [0], acceptedAt: (DAY - 1) * node.DAY_MS + 1000 }];
    expect(node.dailyOffers(3, DAY, ['lisiere'], yesterday, 50).map((q) => q.id)).toContain('daily-defi-edda');
    expect(cf.dailyOffers(3, DAY, ['lisiere'], [], 200).map((q) => q.id)).toEqual(tier5.map((q) => q.id));
  });
});

describe('dialogue de Mira à la réputation 2 (#305)', () => {
  const LINE = 'Avec 25 points de réputation, vos potions coûtent 10 % moins cher chez moi.';

  it('ligne définie dans le NpcDef de Mira, seuil 25 ; ailleurs, toujours à un vrai palier, et chez chaque marchand', () => {
    const mira = node.npcById('npc-marchande')!;
    expect(mira.dialogues).toEqual([{ minReputation: 25, text: LINE }]);
    const tiers = node.REPUTATION_THRESHOLDS.map((t) => t.points);
    for (const n of node.NPCS) for (const l of n.dialogues ?? []) expect(tiers, n.id).toContain(l.minReputation);
    for (const id of Object.keys(node.SHOPS)) expect(node.npcById(id)!.dialogues?.map((l) => l.minReputation), id).toContain(25); // la remise s'annonce
    expect(node.npcDialogues(mira, 0)).toEqual([]);
    expect(node.npcDialogues(mira, 24)).toEqual([]);
    expect(node.npcDialogues(mira, 25)).toEqual([LINE]);
    expect(node.npcDialogues(mira, 24.9)).toEqual([]);
    expect(node.npcGreeting(mira, 24)).toBe(mira.greeting);
    expect(node.npcGreeting(mira, 25)).toBe(`${mira.greeting} ${LINE}`);
    expect(node.npcGreeting(mira, Number.NaN)).toBe(mira.greeting);
    expect(cf.npcGreeting(cf.npcById('npc-marchande')!, 25)).toBe(node.npcGreeting(mira, 25));
    const source = readFileSync(resolve(import.meta.dirname, '../server/src/gameplay.ts'), 'utf8');
    expect(source).toContain(LINE);
  });
});

describe('chaîne du phare et de Perrin (#378)', () => {
  const doneQuest = (id: string): node.QuestState[] => [{ id, progress: [], acceptedAt: 1, completedAt: 2 }];

  it('données : objets de quête, Rémi au Gué, Perrin et Rowan enrichis', () => {
    const huile = node.ITEMS['huile-de-phare']!, croquis = node.ITEMS['croquis-de-rowan']!;
    expect(huile).toEqual({
      id: 'huile-de-phare', name: 'Fiole d’huile de lampe', icon: '🫙',
      description: 'Une fiole d’huile épaisse, enveloppée dans un chiffon. Perrin l’a gardée pour le gardien du phare.',
    });
    expect(croquis).toEqual({
      id: 'croquis-de-rowan', name: 'Croquis de Rowan', icon: '🗒️',
      description: 'Un croquis de traces relevées dans la vase, près des Cabanes du Couchant. Quatre pattes, pas de sabot.',
    });
    for (const id of ['huile-de-phare', 'croquis-de-rowan']) expect(node.SELL[id], id).toBeUndefined();

    const remi = node.npcById('npc-gardien-phare')!;
    expect(remi).toMatchObject({
      name: 'Rémi le gardien du phare', role: 'Gardien du phare', x: 10, z: 122,
      greeting: 'Le phare brûle encore, si le vent ne ment pas. Je ne suis pas parti par lâcheté : l’eau montait trop vite.',
    });
    expect(remi.dialogues!.map((d) => d.minReputation)).toEqual([25, 50]);
    expect(remi.story!.map((l) => l.after)).toEqual(['q-huile-pour-remi', 'q-nouvelles-du-phare']);

    const perrin = node.npcById('npc-eclaireur')!;
    expect(perrin.dialogues!.map((d) => d.minReputation)).toEqual([25, 50]);
    expect(perrin.story!.map((l) => l.after)).toEqual([
      'q-piece-au-vif', 'q-avis-perrin', 'q-colis-eclaireur', 'q-eclaireur', 'q-piquets-perrin',
      'q-solitaire', 'q-rapport-perrin', 'q-huile-pour-remi', 'q-traces-de-rowan', 'q-route-ouest',
    ]);

    const rowan = node.npcById('npc-chasseur')!;
    expect(rowan.dialogues!.map((d) => d.minReputation)).toEqual([25, 50]);
    expect(rowan.story!.map((l) => l.after)).toEqual([
      'q-sangliers', 'q-rapport-rowan', 'q-couteau-rowan', 'q-piece-au-vif', 'q-compte-rowan', 'q-solitaire', 'q-traces-de-rowan',
    ]);

    expect(cf.npcById('npc-gardien-phare')).toEqual(remi);
    expect(cf.ITEMS['huile-de-phare']).toEqual(huile);
    expect(cf.ITEMS['croquis-de-rowan']).toEqual(croquis);
  });

  it('cycle : accepter et rendre les trois quêtes dans l’ordre, objets consommés et récompenses', () => {
    const huileQ = node.questById('q-huile-pour-remi')!;
    const tracesQ = node.questById('q-traces-de-rowan')!;
    const phareQ = node.questById('q-nouvelles-du-phare')!;
    expect(huileQ).toMatchObject({
      title: 'De l’huile pour la flamme', giver: 'npc-eclaireur', turnIn: 'npc-gardien-phare', minLevel: 3,
      requires: ['q-rapport-perrin'], startItems: [{ id: 'huile-de-phare', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'huile-de-phare', count: 1, label: 'Remettre l’huile à Rémi' }],
      rewards: { xp: 90, gold: 15 },
    });
    expect(tracesQ).toMatchObject({
      title: 'Des traces dans la vase', giver: 'npc-chasseur', turnIn: 'npc-eclaireur', minLevel: 4,
      requires: ['q-huile-pour-remi'], startItems: [{ id: 'croquis-de-rowan', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'croquis-de-rowan', count: 1, label: 'Remettre le croquis à Perrin' }],
      rewards: { xp: 160, gold: 20 },
    });
    expect(phareQ).toMatchObject({
      title: 'La flamme tient encore', giver: 'npc-gardien-phare', turnIn: 'npc-gardien-phare', minLevel: 5,
      requires: ['q-huile-pour-remi'],
      objectives: [{ kind: 'visit', target: 'phare-du-ponant', count: 1, label: 'Vérifier le Phare du Ponant' }],
      rewards: { xp: 250, gold: 25 },
    });
    for (const q of [huileQ, tracesQ, phareQ]) { expect(q.zone).toBeUndefined(); expect(cf.questById(q.id)).toEqual(q); }

    // Perrin attend que son rapport soit rendu, et ne parle de la route de l’ouest qu’à qui connaît Rémi.
    expect(node.questOffers('npc-eclaireur', doneQuest('q-solitaire'), 5).map((q) => q.id)).toEqual(['q-rapport-perrin']);
    const reported = doneQuest('q-rapport-perrin');
    expect(node.questOffers('npc-eclaireur', reported, 3).map((q) => q.id)).toContain('q-huile-pour-remi');
    expect(node.questOffers('npc-eclaireur', doneQuest('q-huile-pour-remi'), 5).map((q) => q.id)).toContain('q-route-ouest');

    // 1. Livraison de l’huile à Rémi.
    const a1 = node.acceptQuest(reported, huileQ, {}, 3);
    expect(node.countItem(a1.items, 'huile-de-phare')).toBe(1);
    expect(node.questReady(huileQ, a1.quests.find((q) => q.id === huileQ.id)!, a1.items)).toBe(true);
    expect(node.questTurnIns('npc-gardien-phare', a1.quests, a1.items).map((q) => q.id)).toEqual(['q-huile-pour-remi']);
    expect(node.questTurnIns('npc-eclaireur', a1.quests, a1.items).map((q) => q.id)).not.toContain('q-huile-pour-remi');
    const t1 = node.turnInQuest(a1.quests, huileQ, a1.items, 4);
    expect(t1.quests.find((q) => q.id === huileQ.id)!.completedAt).toBe(4);
    expect(node.countItem(t1.items, 'huile-de-phare')).toBe(0);
    const r1 = node.applyQuestRewards(huileQ, 3, 0, 0, t1.items);
    expect(r1.xp).toBe(awardXp(3, 0, 90).xp);
    expect(r1.gold).toBe(15);

    // 2. Rémi propose d’aller voir la flamme ; Rowan confie son croquis à montrer à Perrin.
    expect(node.questOffers('npc-gardien-phare', t1.quests, 4).map((q) => q.id)).not.toContain('q-nouvelles-du-phare');
    expect(node.questOffers('npc-gardien-phare', t1.quests, 5).map((q) => q.id)).toContain('q-nouvelles-du-phare');
    expect(node.questOffers('npc-chasseur', t1.quests, 3).map((q) => q.id)).not.toContain('q-traces-de-rowan');
    expect(node.questOffers('npc-chasseur', t1.quests, 4).map((q) => q.id)).toContain('q-traces-de-rowan');
    const a2 = node.acceptQuest(t1.quests, tracesQ, {}, 4);
    expect(node.countItem(a2.items, 'croquis-de-rowan')).toBe(1);
    expect(node.questReady(tracesQ, a2.quests.find((q) => q.id === tracesQ.id)!, a2.items)).toBe(true);
    const t2 = node.turnInQuest(a2.quests, tracesQ, a2.items, 5);
    expect(node.countItem(t2.items, 'croquis-de-rowan')).toBe(0);
    const r2 = node.applyQuestRewards(tracesQ, 4, 0, 0, t2.items);
    expect(r2.xp).toBe(awardXp(4, 0, 160).xp);
    expect(r2.gold).toBe(20);

    // 3. Visite du Phare du Ponant pour le compte de Rémi.
    expect(node.questOffers('npc-gardien-phare', t2.quests, 4).map((q) => q.id)).not.toContain('q-nouvelles-du-phare');
    const a3 = node.acceptQuest(t2.quests, phareQ, {}, 5);
    expect(a3.items).toEqual(t2.items);
    expect(a3.quests.find((q) => q.id === phareQ.id)!.progress).toEqual([0]);
    const visited = node.recordVisit(a3.quests, 'phare-du-ponant');
    expect(visited.touched).toEqual(['q-nouvelles-du-phare']);
    expect(node.questReady(phareQ, visited.quests.find((q) => q.id === phareQ.id)!, a3.items)).toBe(true);
    expect(node.questTurnIns('npc-gardien-phare', visited.quests, a3.items).map((q) => q.id)).toEqual(['q-nouvelles-du-phare']);
    const t3 = node.turnInQuest(visited.quests, phareQ, a3.items, 6);
    const r3 = node.applyQuestRewards(phareQ, 5, 0, 0, t3.items);
    expect(r3.xp).toBe(awardXp(5, 0, 250).xp);
    expect(r3.gold).toBe(25);
  });
});

describe('dialogues de réputation pour Rowan et Bruni (#351)', () => {
  for (const [id, cfId, tiers] of [['npc-chasseur', 'npc-chasseur', [25, 50]], ['npc-forgeron', 'npc-forgeron', [25]]] as const) {
    it(`${id} : ligne débloquée au palier 25, accueil inchangé avant`, () => {
      const npc = node.npcById(id)!;
      const cfn = cf.npcById(cfId)!;
      expect(npc.dialogues).toHaveLength(tiers.length);
      expect(npc.dialogues!.map((d) => d.minReputation)).toEqual(tiers);
      expect(npc.dialogues![0].minReputation).toBe(25);
      expect(npc.dialogues![0].text.length).toBeGreaterThan(10);
      expect(node.npcGreeting(npc, 0)).toBe(npc.greeting);
      expect(node.npcGreeting(npc, 24)).toBe(npc.greeting);
      const unlocked = node.npcGreeting(npc, 25);
      expect(unlocked).toBe(`${npc.greeting} ${npc.dialogues![0].text}`);
      expect(cf.npcGreeting(cfn, 25)).toBe(unlocked);
      expect(cfn.dialogues).toEqual(npc.dialogues);
    });
  }
});

describe('dialogues de réputation pour Edda la crieuse (#367)', () => {
  it('paliers 25, 50 et 200 : lignes ajoutées dans l’ordre, accueil de base avant', () => {
    const edda = node.npcById('npc-crieuse')!;
    const cfEdda = cf.npcById('npc-crieuse')!;
    expect(edda.dialogues!.map((d) => d.minReputation)).toEqual([25, 50, 200]);
    expect(edda.dialogues![0].text).toContain('Dix pour cent');
    expect(node.npcGreeting(edda, 0)).toBe(edda.greeting);
    expect(node.npcGreeting(edda, 24)).toBe(edda.greeting);
    const tier1 = node.npcGreeting(edda, 25);
    expect(tier1).toBe(`${edda.greeting} ${edda.dialogues![0].text}`);
    expect(tier1).not.toContain(edda.dialogues![1].text);
    const tier2 = node.npcGreeting(edda, 50);
    expect(tier2).toBe(`${edda.greeting} ${edda.dialogues![0].text} ${edda.dialogues![1].text}`);
    expect(node.npcGreeting(edda, 49)).toBe(tier1);
    expect(cfEdda.dialogues).toEqual(edda.dialogues);
    expect(cf.npcGreeting(cfEdda, 25)).toBe(tier1);
    expect(cf.npcGreeting(cfEdda, 50)).toBe(tier2);
  });
});

describe('journal de collection (bestiaire / collection / exploration)', () => {
  it('rétroactivité : pré-remplit le bestiaire, les objets et l’exploration connus', () => {
    const log = node.retroCollectionLog({ 'defense-sanglier': 4, 'croc-de-loup': 2 }, [
      { id: 'q-bienvenue', progress: [1], acceptedAt: 1, completedAt: 2 },
      { id: 'q-sangliers', progress: [5], acceptedAt: 1, completedAt: 2 },
    ], { lisiere: 60, landes: 10 }, { weapon: 1, armor: 0 });
    expect(log.bestiary['sanglier']).toMatchObject({ seen: true, kills: 5 });
    expect(log.collection['defense-sanglier']).toBe(true);
    expect(log.collection['arme-1']).toBe(true);
    expect(log.exploration.lisiere).toBe(60);
  });

  it('un kill débloque la fiche, ajoute le butin une fois et atteint 25 % (récompense unique)', () => {
    let log = node.emptyCollectionLog();
    let res = node.updateCollectionLog(log, { k: 'kill', mob: 'sanglier', loots: ['defense-sanglier'] });
    expect(res.fresh).toBe(true);
    expect(res.log.bestiary['sanglier']).toEqual({ seen: true, kills: 1, loots: ['defense-sanglier'] });
    expect(res.log.collection['defense-sanglier']).toBe(true);
    // Pousser l'exploration pour franchir 25 %.
    res = node.updateCollectionLog(res.log, { k: 'explore', zone: 'lisiere', pct: 60 });
    expect(res.rewards.some((r) => r.zone === 'lisiere' && r.tier === 25)).toBe(true);
    // Même kill : pas de nouvelle récompense.
    res = node.updateCollectionLog(res.log, { k: 'kill', mob: 'sanglier', loots: ['defense-sanglier'] });
    expect(res.rewards.filter((r) => r.tier === 25)).toEqual([]);
  });

  it('100 % de toutes les zones donne le médaillon du naturaliste ; une zone ajoutée ensuite ne le retire pas', () => {
    let log = node.emptyCollectionLog();
    let gotMedallion = false;
    for (const z of node.ZONES) {
      const { mobs, items } = node.zoneCollection(z.id);
      for (const mob of mobs) log = node.updateCollectionLog(log, { k: 'kill', mob, loots: [] }).log;
      for (const id of items) log = node.updateCollectionLog(log, { k: 'item', id }).log;
      const r = node.updateCollectionLog(log, { k: 'explore', zone: z.id, pct: 100 });
      log = r.log; gotMedallion ||= r.medallion;
    }
    expect(node.collectionPercent(log, 'lisiere')).toBe(100);
    expect(log.medallion).toBe(true);
    expect(gotMedallion).toBe(true);
    // Profil d'avant les Ruines de Valombre : ni fiche, ni butin, ni récompense de la septième zone.
    const old = JSON.parse(JSON.stringify(log)) as node.CollectionLog;
    for (const id of node.zoneCollection('ruines').mobs) delete old.bestiary[id];
    for (const id of node.ZONE_ITEMS.ruines) delete old.collection[id];
    delete old.exploration.ruines;
    old.rewards = old.rewards.filter((r) => !r.startsWith('ruines:'));
    const loaded = node.sanitizeCollectionLog(old)!;
    const next = node.updateCollectionLog(loaded, { k: 'seen', mob: 'revenant' });
    expect(next.log.medallion).toBe(true);
    expect(next.medallion).toBe(false); // pas annoncé une seconde fois
    expect(next.rewards).toEqual([]);
    expect(next.log.rewards).toHaveLength(4 * (node.ZONES.length - 1));
    expect(node.collectionPercent(next.log, 'cretes')).toBe(100);
  });

  it('sanitizeCollectionLog rejette les entrées inconnues et borne les valeurs', () => {
    const log = node.sanitizeCollectionLog({ bestiary: { sanglier: { seen: true, kills: -2, loots: ['defense-sanglier', 'bidule'] }, bidule: { seen: true, kills: 1, loots: [] } }, collection: { 'defense-sanglier': true, '__proto__': true }, exploration: { lisiere: 500, nowhere: 10 }, rewards: ['lisiere:25', 'lisiere:999'], medallion: true, npcs: { 'npc-maire': true, x: true } });
    expect(log?.bestiary.sanglier).toEqual({ seen: true, kills: 0, loots: ['defense-sanglier'] });
    expect(log?.bestiary.bidule).toBeUndefined();
    expect(log?.collection['defense-sanglier']).toBe(true);
    expect(log?.collection['__proto__']).toBeUndefined();
    expect(log?.exploration.lisiere).toBe(100);
    expect(log?.exploration.nowhere).toBeUndefined();
    expect(log?.rewards).toEqual(['lisiere:25']);
    expect(log?.npcs['npc-maire']).toBe(true);
  });
});


describe('primes de chasse de Rowan (#286)', () => {
  it('templates : zones/monstres existants, tranches de niveau, récompenses modestes', () => {
    expect(node.BOUNTY_NPC).toBe('npc-chasseur');
    expect(node.BOUNTY_ABANDON_COOLDOWN_MS).toBeGreaterThan(0);
    expect(new Set(node.BOUNTIES.map((b) => b.id)).size).toBe(node.BOUNTIES.length);
    for (const b of node.BOUNTIES) {
      expect(node.zoneById(b.zone), b.id).toBeDefined();
      expect(mobs.MOB_TYPES[b.mob], b.id).toBeDefined();
      expect(b.count).toBeGreaterThanOrEqual(6);
      expect(b.xp).toBeGreaterThan(0);
      expect(b.gold).toBeGreaterThan(0);
      expect(b.minLevel).toBeLessThanOrEqual(b.maxLevel);
    }
    // Chaque tranche de niveau a une prime dans sa zone, et les zones verrouillées sont ignorées.
    expect(node.bountyOffers(2, ['lisiere'])).toEqual([]); // les premiers pas d'abord
    expect(node.bountyOffers(3, ['lisiere']).map((b) => b.id)).toEqual(['prime-lisiere']);
    expect(node.bountyOffers(3, [])).toEqual([]);
    expect(node.bountyOffers(5, ['lisiere'])).toEqual([]);
    expect(node.bountyOffers(5, ['lisiere', 'bois-sombres']).map((b) => b.id)).toEqual(['prime-bois-sombres']);
    expect(node.bountyOffers(16, ['cretes']).map((b) => b.id)).toEqual(['prime-cretes']);
    expect(node.bountyOffers(16, ['lisiere'])).toEqual([]);
    expect(node.bountyTemplate('prime-inconnue')).toBeUndefined();
    expect(node.bountyTemplate('prime-lisiere')).toBe(node.BOUNTIES[0]);
    // La prime paie moins qu'un contrat de chasse du jour de la même tranche (récompense modeste).
    const prime = node.bountyTemplate('prime-lisiere')!;
    const daily = node.questById('daily-chasse-lisiere')!;
    expect(prime.xp).toBeLessThan(daily.rewards.xp);
    expect(prime.gold).toBeLessThan(daily.rewards.gold);
  });

  it('sélection déterministe : rotation par seq borne, niveau/zones et seq invalide', () => {
    const unlocked = ['falaises', 'marais'];
    expect(node.bountyOffer(10, unlocked, 0)?.id).toBe('prime-falaises');
    expect(node.bountyOffer(10, unlocked, 1)?.id).toBe('prime-marais');
    expect(node.bountyOffer(10, unlocked, 2)?.id).toBe('prime-falaises');
    expect(node.bountyOffer(10, unlocked, -1)?.id).toBe('prime-marais');
    expect(node.bountyOffer(10, unlocked, Number.NaN)?.id).toBe('prime-falaises');
    expect(node.bountyOffer(10, unlocked, Number.POSITIVE_INFINITY)?.id).toBe('prime-falaises');
    expect(node.bountyOffer(1, [])).toBeNull();
  });

  it('progression : seul le type demandé compte, plafonnée à la cible, sans mutation', () => {
    const initial = { id: 'prime-lisiere', progress: 0, acceptedAt: 123 };
    expect(node.recordBountyKill(initial, 'loup-gris')).toBe(initial);
    let state = initial;
    for (let i = 1; i <= 7; i += 1) {
      state = node.recordBountyKill(state, 'sanglier');
      expect(state.progress).toBe(Math.min(6, i));
      expect(state.acceptedAt).toBe(123);
    }
    expect(initial.progress).toBe(0);
    expect(node.recordBountyKill({ id: 'prime-inconnue', progress: 0, acceptedAt: 0 }, 'sanglier')).toEqual({ id: 'prime-inconnue', progress: 0, acceptedAt: 0 });
  });

  it('Node / Cloudflare : mêmes primes, offres et progressions', () => {
    expect(cf.BOUNTIES).toEqual(node.BOUNTIES);
    expect(cf.BOUNTY_ABANDON_COOLDOWN_MS).toBe(node.BOUNTY_ABANDON_COOLDOWN_MS);
    for (const level of [1, 4, 7, 10, 13, 16]) {
      for (const unlocked of [['lisiere'], ['lisiere', 'bois-sombres', 'landes'], node.ZONES.map((z) => z.id)]) {
        expect(cf.bountyOffers(level, unlocked)).toEqual(node.bountyOffers(level, unlocked));
      }
    }
    const state = { id: 'prime-marais', progress: 5, acceptedAt: 9 };
    expect(cf.recordBountyKill(state, 'vipere-des-roseaux')).toEqual(node.recordBountyKill(state, 'vipere-des-roseaux'));
  });
});


describe('foyer personnel : catalogue et règles pures (Node / Cloudflare identiques)', () => {
  const ctx = (over: Partial<node.HomeBuildContext> = {}): node.HomeBuildContext => ({
    level: 16, gold: 5000, items: {}, home: { rooms: [], furniture: [] }, collection: 40, ...over,
  });
  const fullItems = (): Record<string, number> => {
    const items: Record<string, number> = {};
    for (const def of [...node.HOME_ROOMS, ...node.HOME_FURNITURE]) for (const m of def.mats) items[m.id] = (items[m.id] ?? 0) + m.count;
    return items;
  };

  it('4 pièces et 8 à 12 meubles, coûts en or et objets du catalogue ITEMS', () => {
    expect(node.HOME_ROOMS.length).toBe(4);
    expect(node.HOME_FURNITURE.length).toBeGreaterThanOrEqual(8);
    expect(node.HOME_FURNITURE.length).toBeLessThanOrEqual(12);
    for (const def of [...node.HOME_ROOMS, ...node.HOME_FURNITURE]) {
      expect(def.name.length, def.id).toBeGreaterThan(0);
      expect(def.gold, def.id).toBeGreaterThan(0);
      expect(def.mats.length, def.id).toBeGreaterThan(0);
      expect(def.minLevel, def.id).toBeGreaterThanOrEqual(1);
      for (const m of def.mats) {
        expect(node.ITEMS[m.id], `${def.id} : ${m.id}`).toBeDefined();
        expect(m.count, `${def.id} : ${m.id}`).toBeGreaterThan(0);
      }
    }
    for (const f of node.HOME_FURNITURE) expect(node.HOME_ROOMS.some((r) => r.id === f.room), f.id).toBe(true);
    expect(cf.HOME_ROOMS).toEqual(node.HOME_ROOMS);
    expect(cf.HOME_FURNITURE).toEqual(node.HOME_FURNITURE);
  });

  it('construction atomique : débite exactement or et matériaux, sans muter l’entrée', () => {
    const items = fullItems();
    const start = { ...items };
    let res = node.applyBuildHome('halte', ctx({ gold: 100, items }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.gold).toBe(40);
    expect(res.items['defense-sanglier']).toBe(start['defense-sanglier'] - 6);
    expect(res.home).toEqual({ rooms: ['halte'], furniture: [] });

    res = node.applyBuildHome('lit-de-paille', ctx({ gold: res.gold, items: res.items, home: res.home }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.gold).toBe(15);
    expect(res.items['defense-sanglier']).toBe(start['defense-sanglier'] - 10);
    expect(res.home).toEqual({ rooms: ['halte'], furniture: ['lit-de-paille'] });
    expect(items).toEqual(start); // entrée intacte
  });

  it('toute demande invalide est refusée avec sa raison et sans mutation', () => {
    const base = { level: 1, gold: 0, items: {}, home: { rooms: [], furniture: [] }, collection: 0 };
    const reason = (id: string, over: Partial<node.HomeBuildContext> = {}): string => {
      const r = node.applyBuildHome(id, { ...base, ...over });
      expect(r.ok).toBe(false);
      return r.ok ? '' : r.reason;
    };
    expect(reason('inconnu')).toBe('Élément de foyer inconnu.');
    expect(reason('halte')).toBe('Niveau 2 requis.');
    expect(reason('halte', { level: 2, gold: 60, items: { 'defense-sanglier': 5 } })).toBe(`Il te manque 1 × ${node.ITEMS['defense-sanglier'].name}.`);
    expect(reason('halte', { level: 2, gold: 59, items: { 'defense-sanglier': 6 } })).toBe('Il te manque 1 or.');
    expect(reason('halte', { level: 2, gold: 60, items: { 'defense-sanglier': 6 }, home: { rooms: ['halte'], furniture: [] } })).toBe('Déjà construit.');
    expect(reason('lit-de-paille', { level: 16, gold: 1000, items: fullItems() })).toBe('Construis d’abord : Halte accueillante.');
    expect(reason('atelier', { level: 16, gold: 1000, items: fullItems() })).toBe('Construis d’abord : Halte accueillante.');
    expect(reason('trophee-des-elites', { level: 16, gold: 1000, items: fullItems(), home: { rooms: ['halte', 'atelier', 'salle-des-trophees'], furniture: [] }, collection: 17 })).toBe('Collection : 18 découvertes requises.');
    expect(node.applyBuildHome('lit-de-paille', { ...base, level: 16, gold: 1000, items: fullItems(), home: { rooms: ['halte'], furniture: [] }, collection: 0 }).ok).toBe(true);
  });

  it('sanitizeHome et homeView : ids connus, sans doublon, meuble orphelin retiré', () => {
    expect(node.sanitizeHome(null)).toEqual({ rooms: [], furniture: [] });
    expect(node.sanitizeHome({ rooms: ['halte', 'inconnue', 'halte', 42], furniture: ['lit-de-paille', 'lit-de-paille', 'trophee-des-elites', 'x'] }))
      .toEqual({ rooms: ['halte'], furniture: ['lit-de-paille'] });
    const h = node.sanitizeHome({ rooms: ['halte'], furniture: [] });
    expect(cf.sanitizeHome({ rooms: ['halte'], furniture: [] })).toEqual(h);
    expect(node.homeView(h)).toEqual({ rooms: ['halte'], furniture: [] });
    const cat = node.homeCatalog();
    expect(cat.rooms.length).toBe(node.HOME_ROOMS.length);
    expect(cf.homeView(cf.sanitizeHome({ rooms: ['halte'], furniture: [] }))).toEqual(node.homeView(h));
  });
});
