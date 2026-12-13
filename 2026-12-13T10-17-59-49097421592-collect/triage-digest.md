# Digest Triage — 2026-12-13T10-17-59-49097421592-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-13T09:25:36.170Z
- Latence endpoint: **587 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 322388s, tick 36731, joueurs 3, bots 3, mobs 35, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 115707 kills, 0 morts, 43497 compétences, 324 esquives, 0 achats, 440922 or (defense-sanglier max ×12011)
- Delta vs `2026-12-13T10-11-27-49096805661-collect` (+394s): Δticks=197, Δkills=610, Δxp=21636, Δgold=2118, Δmorts=0, Δdist=5790

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×12011, total 20485) (item=defense-sanglier, maxStack=12011, totalGold=440922) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 115707 kills sans aucune mort de bot (5373 min) (kills=115707, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
