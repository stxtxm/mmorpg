# Digest Triage — 2026-12-24T15-56-27-51619494841
- Mode: `local` | Statut: `ok` | Besoin triage IA: **OUI** (mode=local)
- Couverture OK: mobsVisible, questAccepted, questDone, mobKilled, skillUsed, dodgeUsed, shopBought, damageTaken, potionUsed, itemSold, gearUpgraded, dailyAccepted, pingMeasured, inGameBots, ok | Manquante: bossEngaged
- Serveur `node`: uptime 902s, tick 17921, joueurs 3, bots 3, mobs 115, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick (temps mur, charge de la machine comprise): avg 0.37ms, max 4.8ms, lents 0, CPU 0.77 ms/tick, pic joueurs 7, WS invalides 0
- Équilibrage, indicatif (3 bot(s) de référence, 0.75 h-bot ; seule la simulation juge, docs/GAMEPLAY.md): 19588.16 XP/h, 437.93 kills/h, 0 morts/h, niveau 10 en — h, 0 renaissance(s), 0 blocage(s)
- Économie/Combat: 329 kills, 0 morts, 345 compétences, 34 esquives, 8 achats, 1429 or (croc-de-loup max ×11)

## Anomalies: aucune (0)

## Équilibrage : simulation du vrai moteur (seule elle juge)
- Scénario `solo` : `morts-landes` · `zones.landes.deathsPerHour` = 4.96 (fourchette ≤ 4) → constante : assistRange du loup de brume, sinon damage du type le plus meurtrier de la zone (server/src/mobs.ts) ; pas : −1 u, sinon −10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `niveau-9` · `levels.9.minutes` = 6.78 (fourchette 9.8 à 20.3) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `foule` : tous les indicateurs mesurés sont dans leur fourchette.
