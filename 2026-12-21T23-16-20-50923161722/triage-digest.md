# Digest Triage — 2026-12-21T23-16-20-50923161722
- Mode: `local` | Statut: `ok` | Besoin triage IA: **OUI** (mode=local)
- Couverture OK: mobsVisible, questAccepted, questDone, mobKilled, skillUsed, dodgeUsed, shopBought, damageTaken, potionUsed, itemSold, gearUpgraded, dailyAccepted, pingMeasured, inGameBots, ok | Manquante: bossEngaged
- Serveur `node`: uptime 902s, tick 17944, joueurs 3, bots 3, mobs 115, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick (temps mur, charge de la machine comprise): avg 0.27ms, max 4.57ms, lents 0, CPU 0.53 ms/tick, pic joueurs 7, WS invalides 0
- Équilibrage, indicatif (3 bot(s) de référence, 0.75 h-bot ; seule la simulation juge, docs/GAMEPLAY.md): 18816.13 XP/h, 511.17 kills/h, 0 morts/h, niveau 10 en — h, 0 renaissance(s), 0 blocage(s)
- Économie/Combat: 384 kills, 0 morts, 351 compétences, 35 esquives, 7 achats, 1453 or (croc-de-loup max ×15)

## Anomalies: aucune (0)

## Équilibrage : simulation du vrai moteur (seule elle juge)
- Scénario `solo` : `niveau-4` · `levels.4.minutes` = 3.03 (fourchette 3.4 à 7.2) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `niveau-9` · `levels.9.minutes` = 7.07 (fourchette 9.8 à 20.3) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `foule` : `foule-xp` · `xpPerHour` = 37974.44 (fourchette 21600 à 37800) → constante : bonus de groupe par contributeur, groupXpBonus (server/src/combat.ts) ; pas : ±0,05 ; `npm run sim -- --worlds 1 --bots 100 --hours 4 --seed 1 --stagger 60`
