# Digest Triage — 2026-12-13T00-17-44-49044839957-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 20 Hz, humains 1, fenêtre jusqu'à —
- Latence endpoint: **318 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 286371s, tick 11660, joueurs 4, bots 3, mobs 56, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 63767 kills, 0 morts, 25398 compétences, 317 esquives, 0 achats, 222249 or (croc-de-loup max ×5789)
- Delta vs `2026-12-13T00-09-36-49044081590-collect` (+486s): Δticks=470, Δkills=494, Δxp=25656, Δgold=2364, Δmorts=0, Δdist=6507

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (croc-de-loup jusqu'à ×5789, total 15942) (item=croc-de-loup, maxStack=5789, totalGold=222249) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 63767 kills sans aucune mort de bot (4773 min) (kills=63767, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
