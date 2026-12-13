# Digest Triage — 2026-12-13T00-09-36-49044081590-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **NON** (système sain)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à —
- Latence endpoint: **949 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEngaged, ok | Manquante: shopUsed, bossEnabled, deathsOccurred
- Serveur `cloudflare`: uptime 285885s, tick 11190, joueurs 3, bots 3, mobs 42, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 63273 kills, 0 morts, 25181 compétences, 317 esquives, 0 achats, 219885 or (croc-de-loup max ×5710)
- Delta vs `2026-12-12T23-30-55-49040528023-collect` (+2320s): Δticks=1156, Δkills=2529, Δxp=-16900, Δgold=12037, Δmorts=0, Δdist=34026

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (croc-de-loup jusqu'à ×5710, total 15772) (item=croc-de-loup, maxStack=5710, totalGold=219885) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 63273 kills sans aucune mort de bot (4765 min) (kills=63273, deaths=0, potionsUsed=842) → server/src/mobs.ts, server/src/combat.ts
