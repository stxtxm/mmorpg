# Digest Triage — 2026-12-13T03-02-33-49059447086-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-13T02:25:35.994Z
- Latence endpoint: **302 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 296260s, tick 23257, joueurs 3, bots 3, mobs 50, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 75824 kills, 0 morts, 30214 compétences, 317 esquives, 0 achats, 281178 or (croc-de-loup max ×7251)
- Delta vs `2026-12-13T00-17-44-49044839957-collect` (+9889s): Δticks=11597, Δkills=12057, Δxp=-1950, Δgold=58929, Δmorts=0, Δdist=146949

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (croc-de-loup jusqu'à ×7251, total 19884) (item=croc-de-loup, maxStack=7251, totalGold=281178) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 75824 kills sans aucune mort de bot (4938 min) (kills=75824, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
