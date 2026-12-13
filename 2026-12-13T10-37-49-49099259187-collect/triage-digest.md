# Digest Triage — 2026-12-13T10-37-49-49099259187-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-13T10:25:36.005Z
- Latence endpoint: **412 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 323576s, tick 41984, joueurs 3, bots 3, mobs 47, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 4, WS invalides 0
- Économie/Combat: 117688 kills, 0 morts, 44100 compétences, 324 esquives, 0 achats, 448055 or (defense-sanglier max ×12605)
- Delta vs `2026-12-13T10-20-27-49097645832-collect` (+1040s): Δticks=5179, Δkills=1727, Δxp=27506, Δgold=6194, Δmorts=0, Δdist=15311

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×12605, total 21079) (item=defense-sanglier, maxStack=12605, totalGold=448055) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 117688 kills sans aucune mort de bot (5393 min) (kills=117688, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
