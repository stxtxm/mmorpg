# Digest Triage — 2026-12-13T10-46-29-49100051953-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-13T10:25:36.005Z
- Latence endpoint: **261 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 324095s, tick 42243, joueurs 3, bots 3, mobs 47, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick (temps mur, charge de la machine comprise): avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 118509 kills, 0 morts, 44359 compétences, 324 esquives, 0 achats, 450982 or (defense-sanglier max ×12868)
- Delta vs `2026-12-13T10-43-38-49099787236-collect` (+170s): Δticks=84, Δkills=248, Δxp=-9846, Δgold=834, Δmorts=0, Δdist=2502

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×12868, total 21342) (item=defense-sanglier, maxStack=12868, totalGold=450982) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 118509 kills sans aucune mort de bot (5402 min) (kills=118509, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
