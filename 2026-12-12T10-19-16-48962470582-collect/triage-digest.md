# Digest Triage — 2026-12-12T10-19-16-48962470582-collect
- Mode: `collect` | Statut: `paused` | Besoin triage IA: **NON** (système sain)
- Monde en pause : aucun joueur connecté, hors fenêtre de simulation cron. Aucune alarme DO ne tourne.
- Simulation: tick 0 Hz, humains 0, fenêtre jusqu'à 2026-12-12T09:25:36.036Z
- Latence endpoint: **468 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, ok | Manquante: shopUsed, bossEnabled, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 236066s, tick 0, joueurs 3, bots 3, mobs 70, boss désactivé
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 32739 kills, 0 morts, 11789 compétences, 43 esquives, 0 achats, 80031 or (defense-sanglier max ×4133)

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4133, total 11632) (item=defense-sanglier, maxStack=4133, totalGold=80031) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 32739 kills sans aucune mort de bot (3934 min) (kills=32739, deaths=0, potionsUsed=1) → server/src/mobs.ts, server/src/combat.ts
