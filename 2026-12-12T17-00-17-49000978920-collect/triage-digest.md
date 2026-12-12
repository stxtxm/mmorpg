# Digest Triage — 2026-12-12T17-00-17-49000978920-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-12T16:25:36.195Z
- Latence endpoint: **417 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 260124s, tick 80, joueurs 3, bots 3, mobs 52, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 34189 kills, 0 morts, 12673 compétences, 315 esquives, 0 achats, 83569 or (defense-sanglier max ×4447)
- Delta vs `2026-12-12T16-59-33-49000907671-collect` (+45s): Δticks=22, Δkills=45, Δxp=4584, Δgold=379, Δmorts=0, Δdist=615

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4447, total 12504) (item=defense-sanglier, maxStack=4447, totalGold=83569) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 34189 kills sans aucune mort de bot (4335 min) (kills=34189, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
