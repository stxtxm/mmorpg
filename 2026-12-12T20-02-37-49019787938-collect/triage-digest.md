# Digest Triage — 2026-12-12T20-02-37-49019787938-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-12T19:25:36.004Z
- Latence endpoint: **591 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 271066s, tick 1423, joueurs 3, bots 3, mobs 53, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 46907 kills, 0 morts, 18119 compétences, 315 esquives, 0 achats, 142819 or (defense-sanglier max ×4447)
- Delta vs `2026-12-12T19-09-52-49014387271-collect` (+3164s): Δticks=-2330, Δkills=3682, Δxp=-410, Δgold=17190, Δmorts=0, Δdist=44091

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4447, total 12504) (item=defense-sanglier, maxStack=4447, totalGold=142819) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 46907 kills sans aucune mort de bot (4518 min) (kills=46907, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
