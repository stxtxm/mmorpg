# Digest Triage — 2026-12-10T03-16-57-48463124603-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Latence endpoint: **787 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, ok | Manquante: shopUsed, bossEnabled, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 37926s, tick 16780, joueurs 3, bots 3, mobs 27, boss désactivé
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 32554 kills, 0 morts, 11695 compétences, 43 esquives, 0 achats, 79479 or (defense-sanglier max ×4113)
- Delta vs `2026-12-09T21-35-54-48410912457-collect` (+20465s): Δticks=2010, Δkills=20767, Δxp=15342, Δgold=57907, Δmorts=0, Δdist=292464

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4113, total 11577) (item=defense-sanglier, maxStack=4113, totalGold=79479) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 32554 kills sans aucune mort de bot (632 min) (kills=32554, deaths=0, potionsUsed=1) → server/src/mobs.ts, server/src/combat.ts
