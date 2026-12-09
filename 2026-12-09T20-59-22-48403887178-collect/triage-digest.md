# Digest Triage — 2026-12-09T20-59-22-48403887178-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Latence endpoint: **727 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, ok | Manquante: shopUsed, bossEnabled, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 15272s, tick 488, joueurs 3, bots 3, mobs 21, boss désactivé
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 9429 kills, 0 morts, 304 compétences, 1 esquives, 0 achats, 15762 or (defense-sanglier max ×1769)
- Delta vs `2026-12-09T20-55-39-48403216169-collect` (+226s): Δticks=452, Δkills=228, Δxp=-1018, Δgold=855, Δmorts=0, Δdist=2970

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×1769, total 4880) (item=defense-sanglier, maxStack=1769, totalGold=15762) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 9429 kills sans aucune mort de bot (255 min) (kills=9429, deaths=0, potionsUsed=1) → server/src/mobs.ts, server/src/combat.ts
