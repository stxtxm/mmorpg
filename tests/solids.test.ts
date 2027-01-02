import { expect, it } from 'vitest';
import { spawnWorldMobs } from '../server/src/mobs';
import { CAMPS } from '../server/src/geography';
import { SPEED, applyMove, skirt } from '../server/src/movement';
import { freeSpot, isFree } from '../server/src/solids';
import { FOOTPRINTS, PLANTS } from '../server/src/solids-data';
import { bake } from './bake-solids';

it('les obstacles sont ceux du décor affiché (sinon : npx vitest run tests/solids.test.ts -u)', async () => {
  const data = bake();
  for (const dir of ['server/src', 'server/cloudflare/src', 'client/src']) await expect(data).toMatchFileSnapshot(`../${dir}/solids-data.ts`);
}, 30_000);

it('sauvegarde d’avant les murs : posé au milieu d’un obstacle, on apparaît à côté et l’on peut s’en aller', () => {
  for (const [x, z] of [...Object.values(FOOTPRINTS), ...Object.values(PLANTS)].flat()) {
    let at = freeSpot(x, z), turn = 0;
    const from = at, far = Math.hypot(x, z) > 30 ? 1 : -1; // vers le village, ou vers le large si l'on y est
    expect(isFree(at.x, at.z), `${x}, ${z}`).toBe(true);
    for (let t = 0; t < 30 && Math.hypot(at.x - from.x, at.z - from.z) < 9; t += 0.05) {
      const d = Math.hypot(at.x, at.z) || 1;
      ({ turn, ...at } = skirt(at, (-far * at.x) / d, (-far * at.z) / d, SPEED * 0.05, turn, (dx, dz) => applyMove(at, dx, dz, 0.05)));
    }
    expect(Math.hypot(at.x - from.x, at.z - from.z), `coincé en ${x}, ${z}`).toBeGreaterThan(8.9);
  }
});

it('monstres : gîtes dans leur camp, hors des obstacles', () => {
  let seed = 7;
  for (const m of spawnWorldMobs(() => (seed = (seed * 16807) % 2147483647) / 2147483647)) {
    expect(isFree(m.homeX, m.homeZ, 0.5), `${m.type} en ${m.homeX}, ${m.homeZ}`).toBe(true);
    expect(CAMPS.some((c) => Math.hypot(c.x - m.homeX, c.z - m.homeZ) <= c.r + 0.01), m.id).toBe(true);
  }
});
