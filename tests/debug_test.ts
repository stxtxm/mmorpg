import { describe, it, expect } from 'vitest';
import * as node from './server/src/gameplay';
import * as cf from './server/cloudflare/src/gameplay';
import { makeWorld, KEY } from './tests/engine';
import { WORLD_RADIUS } from './server/src/movement';
import { VILLAGE_SAFE_RADIUS } from './server/src/gameplay';

describe('debug collection', () => {
  it('debug: welcome + kill flow', () => {
    const w = makeWorld({ seed: 1 });
    const id = w.join('Ana', KEY, null);
    const welcome = w.last(id, 'welcome');
    console.log('welcome.clog:', JSON.stringify(welcome.clog));
    console.log('welcome.clog.zones:', welcome.clog?.zones);
    console.log('welcome.clog.entries:', welcome.clog?.entries);
    
    // Place mob
    const mobId = w.place('sanglier', 20.8, 0);
    console.log('mob placed at', mobId);
    
    // Move player
    for (let step = 0; step < 80; step += 1) {
      w.say(id, { t: 'input', dx: 0.3, dz: 0, seq: step });
      w.run(0.05);
    }
    console.log('player position after move:', w.me(id));
    
    // Kill mob
    for (let i = 0; i < 60; i++) {
      w.say(id, { t: 'attack', ability: 'basic', target: mobId });
      w.run(0.3);
    }
    
    const updates = w.all(id, 'collectionLogUpdate');
    console.log('collectionLogUpdate count:', updates.length);
    if (updates.length > 0) {
      console.log('last clog:', JSON.stringify(updates.at(-1)!.clog));
    }
    expect(updates.length).toBeGreaterThan(0);
  });
});
