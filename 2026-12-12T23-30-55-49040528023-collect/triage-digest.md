# Digest Triage — 2026-12-12T23-30-55-49040528023-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-12T23:25:35.901Z
- Latence endpoint: **513 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 283565s, tick 10034, joueurs 3, bots 3, mobs 47, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 60744 kills, 0 morts, 24077 compétences, 317 esquives, 0 achats, 207848 or (croc-de-loup max ×5278)
- Delta vs `2026-12-12T21-39-34-49029612443-collect` (+6684s): Δticks=4074, Δkills=7336, Δxp=-8296, Δgold=34457, Δmorts=0, Δdist=97935

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (croc-de-loup jusqu'à ×5278, total 14773) (item=croc-de-loup, maxStack=5278, totalGold=207848) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 60744 kills sans aucune mort de bot (4726 min) (kills=60744, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
