# Digest Triage — 2026-12-12T14-16-03-48984385880-collect
- Mode: `collect` | Statut: `collected` | Besoin triage IA: **OUI** (critical_anomalies_present, bots_stalled)
- Simulation: tick 0.5 Hz, humains 0, fenêtre jusqu'à 2026-12-12T13:25:36.192Z
- Latence endpoint: **800 ms**
- Couverture OK: inGameBots, combatActive, skillsUsed, dodgeUsed, potionUsed, questsProgressed, bossEnabled, ok | Manquante: shopUsed, bossEngaged, deathsOccurred
- Serveur `cloudflare`: uptime 250274s, tick 46, joueurs 3, bots 3, mobs 70, boss actif
- Perf tick: avg 0ms, max 0ms, lents 0, pic joueurs 3, WS invalides 0
- Économie/Combat: 32739 kills, 0 morts, 11789 compétences, 43 esquives, 0 achats, 80031 or (defense-sanglier max ×4133)
- Delta vs `2026-12-12T13-53-07-48982171872-collect` (+1377s): Δticks=-16, Δkills=0, Δxp=0, Δgold=0, Δmorts=0, Δdist=0

## Anomalies dédupliquées
- [critical] `ingame_bots_stalled` (×1, fp=`ingame_bots_stalled:bots immobiles/sans progression sur +#s`): bots immobiles/sans progression sur +1377s → fichiers: server/src/bots.ts, server/cloudflare/src/index.ts

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×4133, total 11632) (item=defense-sanglier, maxStack=4133, totalGold=80031) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 32739 kills sans aucune mort de bot (4171 min) (kills=32739, deaths=0, potionsUsed=531) → server/src/mobs.ts, server/src/combat.ts
- [info] `boss_never_engaged`: Boss activé mais jamais attaqué par les bots habitants (bossEnabled=true, bossHits=0) → server/src/bots.ts
