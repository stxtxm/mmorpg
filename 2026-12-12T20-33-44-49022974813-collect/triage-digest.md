# Digest Triage — 2026-12-12T20-33-44-49022974813-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-12T20:25:35.969Z
- Latence endpoint: **255 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 272931s, tick 856, joueurs 3, bots 3, mobs 51, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 49044 kills, 0 morts, 19037 compétences, 317 esquives, 0 achats, 152994 or (defense-sanglier max ×4447)
- Delta vs `2026-12-12T20-08-52-49020424929-collect` (+1492s): Δticks=-753, Δkills=1749, Δxp=5036, Δgold=8378, Δmorts=0, Δdist=20630

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4447, total 12504) (item=defense-sanglier, maxStack=4447, totalGold=152994) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 49044 kills sans aucune mort de bot (4549 min) (kills=49044, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
