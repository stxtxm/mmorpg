# Digest Triage — 2026-12-09T21-14-18-48406774251-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Latence endpoint: **602 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, ok | Manquante: shopUsed, bossEnabled, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 16165s, tick 12179, joueurs 3, bots 3, mobs 26, boss désactivé
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 10470 kills, 0 morts, 771 compétences, 13 esquives, 0 achats, 18143 or (defense-sanglier max ×1849)
- Delta vs `2026-12-09T21-05-50-48405132618-collect` (+507s): Δticks=8437, Δkills=596, Δxp=-1904, Δgold=1272, Δmorts=0, Δdist=8559

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×1849, total 5131) (item=defense-sanglier, maxStack=1849, totalGold=18143) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 10470 kills sans aucune mort de bot (269 min) (kills=10470, deaths=0, potionsUsed=1) → server/src/mobs.ts, server/src/combat.ts
