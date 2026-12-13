# Digest Triage — 2026-12-13T10-20-27-49097645832-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-13T09:25:36.170Z
- Latence endpoint: **651 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 322536s, tick 36805, joueurs 3, bots 3, mobs 42, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 115961 kills, 0 morts, 43572 compétences, 324 esquives, 0 achats, 441861 or (defense-sanglier max ×12085)
- Delta vs `2026-12-13T10-19-13-49097533741-collect` (+76s): Δticks=38, Δkills=111, Δxp=-13276, Δgold=397, Δmorts=0, Δdist=1113

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×12085, total 20559) (item=defense-sanglier, maxStack=12085, totalGold=441861) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 115961 kills sans aucune mort de bot (5376 min) (kills=115961, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
