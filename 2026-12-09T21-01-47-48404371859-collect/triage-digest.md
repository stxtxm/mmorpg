# Digest Triage — 2026-12-09T21-01-47-48404371859-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Latence endpoint: **531 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, ok | Manquante: shopUsed, bossEnabled, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 15414s, tick 770, joueurs 3, bots 3, mobs 29, boss désactivé
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 9569 kills, 0 morts, 379 compétences, 5 esquives, 0 achats, 16120 or (defense-sanglier max ×1781)
- Delta vs `2026-12-09T20-59-22-48403887178-collect` (+141s): Δticks=282, Δkills=140, Δxp=1214, Δgold=358, Δmorts=0, Δdist=1884

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×1781, total 4919) (item=defense-sanglier, maxStack=1781, totalGold=16120) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 9569 kills sans aucune mort de bot (257 min) (kills=9569, deaths=0, potionsUsed=1) → server/src/mobs.ts, server/src/combat.ts
