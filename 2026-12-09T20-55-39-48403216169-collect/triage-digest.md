# Digest Triage — 2026-12-09T20-55-39-48403216169-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Latence endpoint: **623 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, potionUsed, questsProgressed, ok | Manquante: dodgeUsed, shopUsed, bossEnabled, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 15046s, tick 36, joueurs 3, bots 3, mobs 38, boss désactivé
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 9201 kills, 0 morts, 187 compétences, 0 esquives, 0 achats, 14907 or (defense-sanglier max ×1746)
- Delta vs `2026-12-09T20-44-03-48401020750-collect` (+696s): Δticks=-11271, Δkills=343, Δxp=-40, Δgold=606, Δmorts=0, Δdist=10496

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×1746, total 4809) (item=defense-sanglier, maxStack=1746, totalGold=14907) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 9201 kills sans aucune mort de bot (251 min) (kills=9201, deaths=0, potionsUsed=1) → server/src/mobs.ts, server/src/combat.ts
