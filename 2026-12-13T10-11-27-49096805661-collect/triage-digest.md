# Digest Triage — 2026-12-13T10-11-27-49096805661-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-13T09:25:36.170Z
- Latence endpoint: **392 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 321994s, tick 36534, joueurs 3, bots 3, mobs 44, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 115097 kills, 0 morts, 43296 compétences, 324 esquives, 0 achats, 438804 or (defense-sanglier max ×11810)
- Delta vs `2026-12-13T08-53-51-49089564606-collect` (+4652s): Δticks=2771, Δkills=7618, Δxp=-544, Δgold=27382, Δmorts=0, Δdist=66185

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×11810, total 20284) (item=defense-sanglier, maxStack=11810, totalGold=438804) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 115097 kills sans aucune mort de bot (5367 min) (kills=115097, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
