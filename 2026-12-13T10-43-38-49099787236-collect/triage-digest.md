# Digest Triage — 2026-12-13T10-43-38-49099787236-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-13T10:25:36.005Z
- Latence endpoint: **563 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 323926s, tick 42159, joueurs 3, bots 3, mobs 47, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick (temps mur, charge de la machine comprise): avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 118261 kills, 0 morts, 44280 compétences, 324 esquives, 0 achats, 450148 or (defense-sanglier max ×12787)
- Delta vs `2026-12-13T10-40-39-49099520036-collect` (+180s): Δticks=90, Δkills=299, Δxp=11400, Δgold=1122, Δmorts=0, Δdist=2544

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×12787, total 21261) (item=defense-sanglier, maxStack=12787, totalGold=450148) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 118261 kills sans aucune mort de bot (5399 min) (kills=118261, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
