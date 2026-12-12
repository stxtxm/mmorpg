# Digest Triage — 2026-12-12T02-46-40-48921186201
- Mode: `local` | Statut: `ok` | Besoin triage IA: **OUI** (mode=local, new_anomalies:10)
- Couverture OK: mobsVisible, questAccepted, questDone, mobKilled, skillUsed, dodgeUsed, shopBought, damageTaken, potionUsed, pingMeasured, inGameBots, ok | Manquante: bossEngaged
- Serveur `node`: uptime 182s, tick 3613, joueurs 3, bots 3, mobs 66, boss désactivé
- Perf tick: avg 0.31ms, max 4.31ms, lents 0, pic joueurs 7, WS invalides 0
- Économie/Combat: 45 kills, 0 morts, 15 compétences, 0 esquives, 4 achats, 95 or (potion-soin max ×3)

## Anomalies dédupliquées
- [critical] `mob_out_of_bounds` (×15414, fp=`mob_out_of_bounds@ci-bot-1:mob m# (#,#)`): mob m19 (-49.78,-61.79) → fichiers: server/src/mobs.ts, server/cloudflare/src/mobs.ts
- [critical] `mob_out_of_bounds` (×75, fp=`mob_out_of_bounds@ci-bot-2:mob m# (#,#)`): mob m20 (-38.09,-60.48) → fichiers: server/src/mobs.ts, server/cloudflare/src/mobs.ts
- [critical] `mob_out_of_bounds` (×25, fp=`mob_out_of_bounds@ci-bot-3:mob m# (#,#)`): mob m19 (-49.63,-61.42) → fichiers: server/src/mobs.ts, server/cloudflare/src/mobs.ts
- [critical] `out_of_bounds` (×1175, fp=`out_of_bounds@ci-bot-1:joueur p# x=#`): joueur p6 x=-51.12 → fichiers: server/src/index.ts, server/cloudflare/src/index.ts, server/src/movement.ts
- [critical] `out_of_bounds` (×1, fp=`out_of_bounds@ci-bot-3:joueur p# x=#`): joueur p6 x=-57.34 → fichiers: server/src/index.ts, server/cloudflare/src/index.ts, server/src/movement.ts
- [critical] `out_of_bounds` (×340, fp=`out_of_bounds@ci-bot-1:joueur p# z=#`): joueur p8 z=-51.2 → fichiers: server/src/index.ts, server/cloudflare/src/index.ts, server/src/movement.ts
- [critical] `out_of_bounds` (×3, fp=`out_of_bounds@ci-bot-2:joueur p# x=#`): joueur p6 x=-51.36 → fichiers: server/src/index.ts, server/cloudflare/src/index.ts, server/src/movement.ts
- [critical] `out_of_bounds` (×5, fp=`out_of_bounds@ci-bot-2:joueur p# z=#`): joueur p8 z=-53.27 → fichiers: server/src/index.ts, server/cloudflare/src/index.ts, server/src/movement.ts
- [critical] `out_of_bounds` (×1, fp=`out_of_bounds@ci-bot-4:joueur p# x=#`): joueur p8 x=-58.01 → fichiers: server/src/index.ts, server/cloudflare/src/index.ts, server/src/movement.ts
- [critical] `mob_out_of_bounds` (×22, fp=`mob_out_of_bounds@ci-bot-4:mob m# (#,#)`): mob m21 (-56.96,-36.31) → fichiers: server/src/mobs.ts, server/cloudflare/src/mobs.ts
