# Digest Triage — 2026-12-10T03-17-23-48463185834-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Latence endpoint: **426 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, ok | Manquante: shopUsed, bossEnabled, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 37950s, tick 16827, joueurs 3, bots 3, mobs 24, boss désactivé
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 32580 kills, 0 morts, 11707 compétences, 43 esquives, 0 achats, 79557 or (defense-sanglier max ×4117)
- Delta vs `2026-12-10T03-16-57-48463124603-collect` (+24s): Δticks=47, Δkills=26, Δxp=746, Δgold=78, Δmorts=0, Δdist=333

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4117, total 11585) (item=defense-sanglier, maxStack=4117, totalGold=79557) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 32580 kills sans aucune mort de bot (632 min) (kills=32580, deaths=0, potionsUsed=1) → server/src/mobs.ts, server/src/combat.ts
