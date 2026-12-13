# Digest Triage — 2026-12-13T10-40-39-49099520036-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-13T10:25:36.005Z
- Latence endpoint: **350 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 323746s, tick 42069, joueurs 3, bots 3, mobs 44, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 117962 kills, 0 morts, 44188 compétences, 324 esquives, 0 achats, 449026 or (defense-sanglier max ×12697)
- Delta vs `2026-12-13T10-37-49-49099259187-collect` (+170s): Δticks=85, Δkills=274, Δxp=-26272, Δgold=971, Δmorts=0, Δdist=2535

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×12697, total 21171) (item=defense-sanglier, maxStack=12697, totalGold=449026) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 117962 kills sans aucune mort de bot (5396 min) (kills=117962, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
