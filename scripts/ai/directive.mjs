#!/usr/bin/env node
// Directive du jour (docs/AI_PIPELINE.md) : le code, pas le modèle, choisit quoi concevoir et quel module auditer.
// Il compte ce que le jeu contient en lisant ses propres modules (server/src), puis vise ce qui manque et ce qui
// n'a pas été proposé récemment. Fonctions pures testées ; seule la CLI, en bas, lit le disque, git et GitHub.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { isGenerated, isProtectedPath, originalOf } from './merge-guard.mjs';
import { apiAll, isTrusted } from './trust.mjs';

const SRC = new URL('../../server/src/', import.meta.url).href;
/** Modules du jeu, chargés tels quels : Node lit le TypeScript, il reste à traduire leurs imports `./x.js` en `./x.ts`. */
export async function loadGame() {
  registerHooks({ resolve: (s, ctx, next) => next(ctx.parentURL?.startsWith(SRC) ? s.replace(/^(\.\/.*)\.js$/, '$1.ts') : s, ctx) });
  const modules = await Promise.all(['zones', 'geography', 'combat', 'mobs', 'gameplay'].map((m) => import(`${SRC}${m}.ts`)));
  return Object.assign({}, ...modules);
}

/** Tous les identifiants pris, par famille : `{ quêtes: [[id, nom], …], … }`. */
export const takenIds = (game) => ({
  zones: game.ZONES.map((z) => [z.id, z.name]),
  hameaux: game.HAMLETS.map((h) => [h.id, h.name]),
  'lieux-dits': game.POIS.map((p) => [p.id, p.name]),
  camps: game.CAMPS.map((c) => [c.id, c.name]),
  PNJ: game.NPCS.map((n) => [n.id, n.name]),
  monstres: Object.values(game.MOB_TYPES).map((m) => [m.type, m.name]),
  objets: Object.values(game.ITEMS).map((i) => [i.id, i.name]),
  quêtes: game.QUESTS.map((q) => [q.id, q.title]),
});

const segment = (x, z, [ax, az], [bx, bz]) => {
  const [dx, dz] = [bx - ax, bz - az];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - ax - t * dx, z - az - t * dz);
};

/** Les trois plus grands disques de terre libre : hors zones, village, hameaux, eau et mer. */
function freeLand(game) {
  const spots = [];
  for (let x = 6 - game.WORLD_RADIUS; x < game.WORLD_RADIUS; x += 12) {
    for (let z = 6 - game.WORLD_RADIUS; z < game.WORLD_RADIUS; z += 12) {
      if (game.ZONES.some((zone) => game.pointInPolygon(x, z, zone.poly))) continue;
      const r = Math.floor(Math.min(
        game.WORLD_RADIUS - Math.hypot(x, z), Math.hypot(x, z) - game.VILLAGE_SAFE_RADIUS,
        ...[...game.HAMLETS, ...game.POOLS].map((h) => Math.hypot(x - h.x, z - h.z) - h.r),
        ...game.ZONES.flatMap(({ poly }) => poly.map((p, i) => segment(x, z, p, poly[(i + 1) % poly.length]))),
        ...game.STREAM.slice(1).map((p, i) => segment(x, z, game.STREAM[i], p)),
      ));
      if (r > 0) spots.push({ x, z, r });
    }
  }
  const best = [];
  for (const s of spots.sort((a, b) => b.r - a.r)) {
    if (best.length < 3 && best.every((b) => Math.hypot(b.x - s.x, b.z - s.z) > b.r + s.r)) best.push(s);
  }
  return best;
}

/** Ce que le jeu contient, zone par zone, et ce qui y manque. */
export function takeStock(game) {
  const quests = game.QUESTS.filter((q) => !q.daily);
  const zoneAt = (p) => game.ZONES.find((z) => game.pointInPolygon(p.x, p.z, z.poly))?.id;
  const homeOf = (q) => q.zone ?? game.NPCS.find((n) => n.id === q.giver)?.zone;
  const visits = (list) => list.flatMap((q) => q.objectives.filter((o) => o.kind === 'visit').map((o) => o.target));
  const memory = (npc) => npc.story?.length ?? 0;
  const visited = new Set(visits(quests));
  const place = (id, name, levels) => {
    const own = quests.filter((q) => homeOf(q) === id);
    const npcs = game.NPCS.filter((n) => n.zone === id);
    const camps = game.CAMPS.filter((c) => c.zone === id);
    return {
      id, name, levels, quests: own.length, visits: visits(own).length, npcs: npcs.length, memory: npcs.reduce((n, p) => n + memory(p), 0),
      pois: game.POIS.filter((p) => zoneAt(p) === id).length,
      camps: camps.length, elites: camps.filter((c) => c.spawns.some((s) => game.MOB_TYPES[s.type].elite)).length,
    };
  };
  return {
    zones: game.ZONES.map((z) => place(z.id, z.name, `${z.levelMin}-${z.levelMax}`)),
    // Village, hameaux et chemins : ce que le jeu ne rattache à aucune zone.
    village: place(undefined, 'Village et hameaux', '—'),
    npcs: game.NPCS.map((n) => ({ id: n.id, name: n.name, lines: memory(n) + (n.dialogues?.length ?? 0), quests: quests.filter((q) => q.giver === n.id).length })),
    pois: game.POIS.filter((p) => !visited.has(p.id)).map((p) => ({ id: p.id, name: p.name })),
    // Part de l'XP d'un niveau que donnent ses quêtes : les niveaux creux d'abord.
    levels: Array.from({ length: game.MAX_LEVEL - 1 }, (_, i) => ({
      level: i + 1, share: quests.filter((q) => (q.minLevel ?? 1) === i + 1).reduce((n, q) => n + q.rewards.xp, 0) / game.xpToNext(i + 1),
    })).sort((a, b) => a.share - b.share),
    free: freeLand(game),
  };
}

const byNeed = (list, need) => [...list].sort((a, b) => need(a) - need(b));
const spot = (f) => ({ id: `${f.x},${f.z}`, text: `un disque libre de ${f.r} u autour de (${f.x}, ${f.z}), hors de toute zone et de l'eau` });

/** Thèmes d'une extension : ce qu'elle doit contenir, et où elle manque le plus (cibles, de la plus utile à la moins). */
export const THEMES = [
  {
    id: 'chaine', label: 'une chaîne de quêtes scénarisée',
    brief: "Quatre à six quêtes qui racontent une seule histoire : quelqu'un demande, on va voir, on comprend de travers, on agit, on rapporte. Des genres d'objectifs variés, au moins une visite de lieu-dit, jamais deux « vaincre N » d'affilée. Pars d'un fil ouvert de `docs/UNIVERS.md` proche de la cible et referme-le. Chaque personnage touché garde une réplique `story` de ce qui s'est passé.",
    targets: (s) => byNeed(s.zones, (z) => z.visits + z.memory + z.quests / 100).map((z) => ({ id: z.id, text: `${z.name} (niveaux ${z.levels}) : ${z.quests} quêtes, dont ${z.visits} de visite ; ${z.memory} réplique(s) qui se souvienne(nt) du joueur` })),
  },
  {
    id: 'personnages', label: 'des personnages et leurs dialogues',
    brief: "Deux ou trois personnages qui se connaissent, se doivent quelque chose et ne racontent pas la même version. Pour chacun : l'accueil, une réplique `story` après chaque quête qui le concerne, les répliques de réputation, et deux ou trois quêtes de relation qui les font bouger l'un par rapport à l'autre. Au moins un personnage neuf, avec son modèle.",
    targets: (s) => byNeed(s.npcs, (n) => n.lines + n.quests / 100).map((n) => ({ id: n.id, text: `${n.name} : ${n.lines} réplique(s) en plus de l'accueil, ${n.quests} quête(s)` })),
  },
  {
    id: 'elite', label: 'une élite ou un boss de zone',
    brief: "Un combat que l'on raconte : une bête (ou un mort de Valombre) que les gens du coin ont nommée, son repaire au bout de la zone, une frappe lourde annoncée au sol que l'on apprend à lire, un butin garanti. Avant lui, deux ou trois quêtes d'indices ; après, ce que ça change pour ceux qui vivaient à côté. Équilibre d'après l'élite de même niveau. Le Titan reste hors sujet.",
    targets: (s) => byNeed(s.zones, (z) => z.elites).map((z) => ({ id: z.id, text: `${z.name} (niveaux ${z.levels}) : ${z.elites} élite(s) pour ${z.camps} camps` })),
  },
  {
    id: 'hameau', label: 'un hameau et ses gens',
    brief: "Un lieu habité de plus : ses maisons, sa route, deux ou trois personnages neufs, un lieu-dit à sa porte, et une raison d'y revenir (une boutique, une halte entre deux zones, une chaîne de trois quêtes). Il vit de quelque chose que l'on voit.",
    targets: (s) => s.free.filter((f) => f.r >= 24).map(spot),
  },
  {
    id: 'zone', label: 'une zone ou une sous-zone',
    brief: "Un coin de carte qui se traverse et dont on se souvient : son terrain, ses camps nommés, ses lieux-dits, ses habitants, son danger propre et une chaîne de quêtes qui dit ce qui s'y passe. Une zone neuve entre dans le jeu en parallèle d'une autre (même `from`, mêmes niveaux) ; sans place pour elle, agrandis une zone existante d'un quartier entier : deux camps, deux lieux-dits, un personnage.",
    targets: (s) => [...s.free.filter((f) => f.r >= 40).map(spot), ...byNeed(s.zones, (z) => z.pois + z.camps).map((z) => ({ id: z.id, text: `${z.name} (niveaux ${z.levels}) : ${z.camps} camps, ${z.pois} lieux-dits` }))],
  },
  {
    id: 'systeme', label: 'une fonctionnalité de jeu',
    brief: "Une mécanique que `docs/GAMEPLAY.md` ne connaît pas encore et qui donne une décision de plus au joueur, au combat, en voyage ou en ville. Elle s'appuie sur ce qui existe (quêtes, lieux, camps, réputation, objets), vit dans le moteur partagé et se joue aussi bien au clavier qu'au pouce. Une seule mécanique, complète et servie par du contenu, plutôt que trois ébauches.",
    targets: () => [{ id: 'libre', text: "à toi de choisir, d'après `docs/GAMEPLAY.md`, ses limites et ce que les bots n'exercent jamais" }],
  },
  {
    id: 'monde', label: 'la vie du monde',
    brief: "Ce qui se passe quand personne ne regarde : une bête rare qui ne sort que la nuit, une caravane entre deux avant-postes, un camp que l'on trouve déserté, une nuit de brume sur les Landes. Le joueur le remarque, peut s'en mêler, et quelqu'un en parle. L'événement se calcule depuis l'horloge du serveur : ni message par tick, ni sauvegarde.",
    targets: (s) => byNeed(s.zones, (z) => z.pois).map((z) => ({ id: z.id, text: `${z.name} (niveaux ${z.levels})` })),
  },
];

/**
 * Thème et cible du jour. Les quatre derniers thèmes proposés attendent leur tour, le jour choisit parmi les autres
 * (un modèle à sec ne bloque donc pas la rotation) ; dans le thème, la cible la plus démunie pas encore servie.
 * @param {ReturnType<typeof takeStock>} stock
 * @param {{ theme: string, target: string }[]} used thèmes des extensions déjà proposées, de la plus récente à la plus ancienne
 * @param {number} day numéro du jour
 */
export function pickTheme(stock, used, day) {
  const waiting = used.slice(0, 4).map((u) => u.theme);
  const ready = THEMES.filter((t) => !waiting.includes(t.id) && t.targets(stock).length);
  const theme = ready[day % ready.length];
  const targets = theme.targets(stock);
  return { theme, target: targets.find((t) => !used.some((u) => u.theme === theme.id && u.target === t.id)) ?? targets[0] };
}

/** Module à auditer : les quatorze plus gros ou plus remués, un par jour. */
export function pickAudit(files, day) {
  const weight = (f) => f.lines + 3 * f.churn;
  const pool = [...files].sort((a, b) => weight(b) - weight(a)).slice(0, 14).sort((a, b) => a.path.localeCompare(b.path));
  return pool[day % pool.length];
}

/** Inventaire en Markdown, pour un agent ou un humain. */
export function stockReport(stock) {
  return [
    '## Le jeu aujourd’hui (compté dans le code)',
    '',
    '| Zone | Niveaux | Quêtes | dont visite | PNJ | Répliques `story` | Lieux-dits | Camps | dont élites |',
    '|---|---|---|---|---|---|---|---|---|',
    ...[...stock.zones, stock.village].map((z) => `| ${z.name}${z.id ? ` (\`${z.id}\`)` : ''} | ${z.levels} | ${z.quests} | ${z.visits} | ${z.npcs} | ${z.memory} | ${z.pois} | ${z.camps} | ${z.elites} |`),
    '',
    `- Niveaux les moins fournis en quêtes (part de l'XP du niveau) : ${stock.levels.slice(0, 5).map((l) => `${l.level} (${Math.round(l.share * 100)} %)`).join(', ')}.`,
    `- PNJ les moins bavards : ${byNeed(stock.npcs, (n) => n.lines).slice(0, 5).map((n) => `${n.name} (${n.lines} réplique(s) hors accueil)`).join(', ')}.`,
    `- Lieux-dits qu'aucune quête ne visite : ${stock.pois.map((p) => `${p.name} (\`${p.id}\`)`).join(', ') || 'aucun'}.`,
    `- Terre libre : ${stock.free.map((f) => `${f.r} u autour de (${f.x}, ${f.z})`).join(' ; ')}.`,
  ].join('\n');
}

// --- CLI ---
// directive.mjs                 → inventaire et identifiants pris (sans réseau : pour un agent ou un humain)
// directive.mjs conception      → directive du jour ; écrit `theme=` et `subjects=` (sujets de l'atelier) dans $GITHUB_OUTPUT
// directive.mjs audit           → module à auditer aujourd'hui
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cmd = process.argv[2] ?? '';
  const day = Math.floor(Date.now() / 86_400_000);
  if (cmd === 'audit') {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const churn = new Map();
    for (const row of git('log', '--since=14.days', '--numstat', '--format=', '--', 'server', 'client').split('\n')) {
      const [added, removed, path] = row.split('\t');
      if (path) churn.set(path, (churn.get(path) ?? 0) + (Number(added) || 0) + (Number(removed) || 0));
    }
    // Un module partagé n'est audité que dans `server/src` ; un chemin protégé n'est pas corrigé par un agent.
    const files = git('ls-files', 'server/src/*.ts', 'client/src/*.ts').split('\n').filter((p) => p && !isProtectedPath(p) && !isGenerated(p) && originalOf(p) === p)
      .map((path) => ({ path, lines: readFileSync(path, 'utf8').split('\n').length, churn: churn.get(path) ?? 0 }));
    const { path, lines, churn: moved } = pickAudit(files, day);
    console.log(`# Audit du jour : \`${path}\`\n\n- ${lines} lignes, ${moved} modifiées depuis quatorze jours.\n- Derniers commits qui l'ont touché :\n${git('log', '-8', '--format=  - %h %ad %s', '--date=short', '--', path).trimEnd()}`);
    process.exit(0);
  }

  const game = await loadGame();
  const stock = takeStock(game);
  if (cmd === 'conception') {
    // Import différé : triage-publish.mjs charge lui-même ce module, pour connaître les identifiants pris.
    const { extensionHold, themeOf } = await import('./triage-publish.mjs');
    const past = apiAll(`repos/${process.env.GITHUB_REPOSITORY}/issues?state=all&labels=extension`).filter((i) => !i.pull_request && isTrusted(i));
    const used = past.map((i) => themeOf(i.body)).filter(Boolean);
    const { theme, target } = pickTheme(stock, used, day);
    console.log([
      `# Directive du jour : ${theme.label}`, '', theme.brief, '', `- **Cible** : ${target.text}.`,
      `- Extensions déjà proposées, à ne pas refaire : ${past.slice(0, 10).map((i) => `« ${i.title} »`).join(', ') || 'aucune'}.`, '',
    ].join('\n'));
    // Extension du jour déjà proposée, ou trop en cours : l'atelier ne fait que l'audit.
    const hold = extensionHold(past);
    if (hold) console.error(`::notice::pas de conception aujourd'hui : ${hold}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `theme=${theme.id}:${target.id}\nsubjects=${JSON.stringify(hold ? ['audit'] : ['conception', 'audit'])}\n`);
  }
  console.log(stockReport(stock));
  console.log(`\n## Identifiants pris\n\n${Object.entries(takenIds(game)).map(([kind, list]) => `- ${kind} : ${list.map(([id, name]) => `\`${id}\` ${name}`).join(' · ')}`).join('\n')}`);
}
