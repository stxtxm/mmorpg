import { describe, expect, it } from 'vitest';
import { clampView, goalView, heading, mapPos, paintTile, placeAt, questGoal, zoneLabel, zoomAt, type View } from '../client/src/worldmap';
import { CAMPS, HAMLETS, POIS, STREAM, WORLD_RADIUS } from '../client/src/geography';
import { ALL_DAILY_QUESTS, NPCS, QUESTS, VILLAGE_SAFE_RADIUS, ZONES } from '../server/src/gameplay';

const SIZES: Array<[string, number, number]> = [['bureau', 874, 607], ['téléphone', 366, 430], ['paysage', 500, 314], ['petit téléphone', 296, 268]];

describe('cadrage de la carte', () => {
  it.each(SIZES)('%s : au plus loin, toute l’île tient dans la vue', (_, w, h) => {
    expect(2 * WORLD_RADIUS * clampView({ cx: 0, cy: 0, k: 0, w, h }).k).toBeLessThan(Math.min(w, h));
  });

  it('ne perd jamais l’île de vue, même poussée loin au large', () => {
    const v = clampView({ cx: 5000, cy: 5000, k: 3, w: 800, h: 600 });
    expect(v.cx - v.w / 2 / v.k).toBeLessThan(WORLD_RADIUS);
    expect(v.cy - v.h / 2 / v.k).toBeLessThan(WORLD_RADIUS);
  });

  it('zoome autour du pointeur : le lieu visé reste dessous', () => {
    const v: View = { cx: 40, cy: -60, k: 2, w: 800, h: 600 }, at = (o: View): number[] => [(150 - o.w / 2) / o.k + o.cx, (420 - o.h / 2) / o.k + o.cy];
    const z = zoomAt(v, 150, 420, 1.6);
    expect(z.k).toBeCloseTo(3.2);
    at(z).forEach((c, i) => expect(c).toBeCloseTo(at(v)[i]));
  });

  it('les noms de zones ne se touchent pas et laissent voir le village', () => {
    const k = 0.94, halfW = 62 / k, halfH = 24 / k; // île entière sur un écran 1280 × 720, étiquette de deux lignes et ses niveaux
    const spots = ZONES.map((z) => zoneLabel(z.poly, halfW, halfH, VILLAGE_SAFE_RADIUS));
    spots.forEach(([x, y], i) => {
      expect(Math.hypot(Math.max(Math.abs(x) - halfW, 0), Math.max(Math.abs(y) - halfH, 0)), ZONES[i].name).toBeGreaterThanOrEqual(VILLAGE_SAFE_RADIUS);
      expect(Math.hypot(x, y), ZONES[i].name).toBeLessThan(WORLD_RADIUS);
      for (let j = 0; j < i; j++) expect(Math.abs(x - spots[j][0]) < 2 * halfW && Math.abs(y - spots[j][1]) < 2 * halfH, `${ZONES[i].name} sur ${ZONES[j].name}`).toBe(false);
    });
  });
});

describe('où suis-je, où aller', () => {
  it('nomme le village, le hameau, la zone et les prairies', () => {
    const at = (x: number, z: number): string => placeAt(ZONES, VILLAGE_SAFE_RADIUS, x, z).name;
    const wolves = CAMPS.find((c) => c.zone === 'bois-sombres')!;
    expect([at(0, 0), at(HAMLETS[0].x, HAMLETS[0].z), at(wolves.x, wolves.z), at(0, -60)]).toEqual(['Clairière-du-Vent', HAMLETS[0].name, 'Bois des Ombres', 'Prairies']);
    expect(placeAt(ZONES, VILLAGE_SAFE_RADIUS, wolves.x, wolves.z).sub).toBe('Niveaux 4 à 7');
  });

  it('+X est à l’ouest et +Z au sud : cap, distance arrondie, arrivée', () => {
    const goal = { x: -100, z: 0, r: 0, label: 'Le pont', quest: '' }, home = { x: 0, z: 0 };
    expect(heading(home, goal)).toEqual({ dist: 100, angle: 90 });
    expect(goalView(home, goal)).toEqual({ text: 'Le pont, 100\u00a0m', dir: 'à l’est', angle: 90 });
    expect(goalView(home, { ...goal, x: 60, z: 60 }).dir).toBe('au sud-ouest');
    expect(goalView(home, { ...goal, r: 97 })).toEqual({ text: 'Le pont, tu\u00a0y\u00a0es', dir: '', angle: null }); // dans le camp
  });

  it('mène au premier objectif inachevé, puis à qui rend la quête', () => {
    const boars = CAMPS.filter((c) => c.spawns.some((s) => s.type === 'sanglier')), poi = POIS[0], mayor = NPCS[0];
    const q = { title: 'Essai', zone: 'lisiere', turnIn: mayor.id, objectives: [{ kind: 'kill' as const, target: 'sanglier', count: 3, label: '' }, { kind: 'visit' as const, target: poi.id, count: 1, label: '' }, { kind: 'collect' as const, target: 'defense-sanglier', count: 2, label: '' }] };
    const goal = (have: number[], loots = {}): ReturnType<typeof questGoal> => questGoal(q, have, boars[1], NPCS, loots);
    expect(goal([2, 0, 0])).toMatchObject({ x: boars[1].x, z: boars[1].z, label: boars[1].name }); // le camp le plus proche
    expect(goal([3, 0, 0])).toMatchObject({ label: poi.name, r: 0 });
    expect(goal([3, 1, 0], { sanglier: ['defense-sanglier'] })).toMatchObject({ label: boars[1].name });
    expect(CAMPS.find((c) => c.name === goal([3, 1, 0])!.label)!.zone).toBe('lisiere'); // butin jamais vu : la zone de la quête
    expect(goal([3, 1, 2])).toMatchObject({ label: mayor.name });
  });

  it('toute quête et tout contrat du jeu a un but à montrer', () => {
    for (const q of [...QUESTS, ...ALL_DAILY_QUESTS]) expect(questGoal(q, [], { x: 0, z: 0 }, NPCS, {}), q.id).not.toBeNull();
  });
});

describe('relief peint', () => {
  it('eau bleue sur la terre peinte et trouée sur le parchemin, terre ferme opaque', () => {
    const pixel = (x: number, z: number): { land: number[]; paper: number[] } => {
      const [mx, my] = mapPos(x, z), t = paintTile(mx, my, 1, 1, 1);
      return { land: [...t.land], paper: [...t.paper] };
    };
    const river = pixel(...STREAM[Math.floor(STREAM.length / 2)]), square = pixel(0, 0);
    expect(river.paper[3]).toBe(0);
    expect(river.land[2]).toBeGreaterThan(river.land[0]);
    expect(square.paper[3]).toBe(255);
    expect(square.land[3]).toBe(255);
  });
});
