# Digest Triage — 2026-12-13T08-53-51-49089564606-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-13T08:25:36.002Z
- Latence endpoint: **469 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 317341s, tick 33763, joueurs 3, bots 3, mobs 51, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 107479 kills, 0 morts, 40921 compétences, 324 esquives, 0 achats, 411422 or (croc-de-loup max ×10736)
- Delta vs `2026-12-13T03-02-58-49059463868` (+316440s): Δticks=15828, Δkills=105984, Δxp=17766, Δgold=408419, Δmorts=0, Δdist=1460867

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (croc-de-loup jusqu'à ×10736, total 27957) (item=croc-de-loup, maxStack=10736, totalGold=411422) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 107479 kills sans aucune mort de bot (5289 min) (kills=107479, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
