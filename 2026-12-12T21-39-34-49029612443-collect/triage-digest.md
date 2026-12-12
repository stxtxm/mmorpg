# Digest Triage — 2026-12-12T21-39-34-49029612443-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-12T21:25:35.970Z
- Latence endpoint: **403 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 276881s, tick 5960, joueurs 3, bots 3, mobs 42, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 53408 kills, 0 morts, 20900 compétences, 317 esquives, 0 achats, 173391 or (defense-sanglier max ×4449)
- Delta vs `2026-12-12T20-33-44-49022974813-collect` (+3950s): Δticks=5104, Δkills=4364, Δxp=6146, Δgold=20397, Δmorts=0, Δdist=57965

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4449, total 12514) (item=defense-sanglier, maxStack=4449, totalGold=173391) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 53408 kills sans aucune mort de bot (4615 min) (kills=53408, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
