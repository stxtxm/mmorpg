# Digest Triage — 2026-12-09T21-05-50-48405132618-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Latence endpoint: **867 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, ok | Manquante: shopUsed, bossEnabled, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 15658s, tick 3742, joueurs 4, bots 3, mobs 22, boss désactivé
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 9874 kills, 0 morts, 506 compétences, 9 esquives, 0 achats, 16871 or (defense-sanglier max ×1807)
- Delta vs `2026-12-09T21-01-47-48404371859-collect` (+245s): Δticks=2972, Δkills=305, Δxp=2358, Δgold=751, Δmorts=0, Δdist=3455

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×1807, total 5004) (item=defense-sanglier, maxStack=1807, totalGold=16871) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 9874 kills sans aucune mort de bot (261 min) (kills=9874, deaths=0, potionsUsed=1) → server/src/mobs.ts, server/src/combat.ts
