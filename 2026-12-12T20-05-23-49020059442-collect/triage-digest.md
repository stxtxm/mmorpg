# Digest Triage — 2026-12-12T20-05-23-49020059442-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-12T19:25:36.004Z
- Latence endpoint: **483 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 271233s, tick 1507, joueurs 3, bots 3, mobs 52, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 47049 kills, 0 morts, 18186 compétences, 315 esquives, 0 achats, 143437 or (defense-sanglier max ×4447)
- Delta vs `2026-12-12T20-02-37-49019787938-collect` (+167s): Δticks=84, Δkills=142, Δxp=-4128, Δgold=618, Δmorts=0, Δdist=2637

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4447, total 12504) (item=defense-sanglier, maxStack=4447, totalGold=143437) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 47049 kills sans aucune mort de bot (4521 min) (kills=47049, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
