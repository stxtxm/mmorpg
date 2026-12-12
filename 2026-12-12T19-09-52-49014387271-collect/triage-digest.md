# Digest Triage — 2026-12-12T19-09-52-49014387271-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-12T18:25:36.155Z
- Latence endpoint: **612 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 267901s, tick 3753, joueurs 3, bots 3, mobs 45, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 43225 kills, 0 morts, 16558 compétences, 315 esquives, 0 achats, 125629 or (defense-sanglier max ×4447)
- Delta vs `2026-12-12T17-00-17-49000978920-collect` (+7777s): Δticks=3673, Δkills=9036, Δxp=3528, Δgold=42060, Δmorts=0, Δdist=107145

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4447, total 12504) (item=defense-sanglier, maxStack=4447, totalGold=125629) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 43225 kills sans aucune mort de bot (4465 min) (kills=43225, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
