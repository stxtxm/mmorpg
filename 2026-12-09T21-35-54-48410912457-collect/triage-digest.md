# Digest Triage — 2026-12-09T21-35-54-48410912457-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Latence endpoint: **414 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, ok | Manquante: shopUsed, bossEnabled, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 17461s, tick 14770, joueurs 3, bots 3, mobs 19, boss désactivé
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 11787 kills, 0 morts, 1438 compétences, 24 esquives, 0 achats, 21572 or (defense-sanglier max ×1967)
- Delta vs `2026-12-09T21-14-18-48406774251-collect` (+1296s): Δticks=2591, Δkills=1317, Δxp=-5160, Δgold=3429, Δmorts=0, Δdist=17946

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×1967, total 5482) (item=defense-sanglier, maxStack=1967, totalGold=21572) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 11787 kills sans aucune mort de bot (291 min) (kills=11787, deaths=0, potionsUsed=1) → server/src/mobs.ts, server/src/combat.ts
