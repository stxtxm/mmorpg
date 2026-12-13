# Digest Triage — 2026-12-13T10-19-13-49097533741-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-13T09:25:36.170Z
- Latence endpoint: **613 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 322460s, tick 36767, joueurs 3, bots 3, mobs 40, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 115850 kills, 0 morts, 43536 compétences, 324 esquives, 0 achats, 441464 or (defense-sanglier max ×12047)
- Delta vs `2026-12-13T10-17-59-49097421592-collect` (+72s): Δticks=36, Δkills=143, Δxp=-13042, Δgold=542, Δmorts=0, Δdist=984

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×12047, total 20521) (item=defense-sanglier, maxStack=12047, totalGold=441464) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 115850 kills sans aucune mort de bot (5374 min) (kills=115850, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
