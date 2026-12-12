# Digest Triage — 2026-12-12T15-56-53-48994464144-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-12T15:25:36.202Z
- Latence endpoint: **538 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEnabled, ok | Manquante: shopUsed, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 256323s, tick 15, joueurs 3, bots 3, mobs 70, boss actif
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 32739 kills, 0 morts, 11789 compétences, 43 esquives, 0 achats, 80031 or (defense-sanglier max ×4133)
- Delta vs `2026-12-12T15-00-05-48988691637-collect` (+3410s): Δticks=-45, Δkills=0, Δxp=0, Δgold=0, Δmorts=0, Δdist=30240

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4133, total 11632) (item=defense-sanglier, maxStack=4133, totalGold=80031) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 32739 kills sans aucune mort de bot (4272 min) (kills=32739, deaths=0, potionsUsed=841) → server/src/mobs.ts, server/src/combat.ts
- [info] `boss_never_engaged`: Boss activé mais jamais attaqué par les bots habitants (bossEnabled=true, bossHits=0) → server/src/bots.ts
