# Digest Triage — 2026-12-19T17-55-47-50520193776
- Mode: `local` | Statut: `ok` | Besoin triage IA: **OUI** (mode=local)
- Couverture OK: mobsVisible, questAccepted, questDone, mobKilled, skillUsed, dodgeUsed, shopBought, damageTaken, potionUsed, itemSold, gearUpgraded, dailyAccepted, pingMeasured, inGameBots, ok | Manquante: bossEngaged
- Serveur `node`: uptime 902s, tick 17929, joueurs 3, bots 3, mobs 116, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick (temps mur, charge de la machine comprise): avg 0.32ms, max 5.91ms, lents 0, CPU 0.65 ms/tick, pic joueurs 7, WS invalides 0
- Équilibrage, indicatif (3 bot(s) de référence, 0.75 h-bot ; seule la simulation juge, docs/GAMEPLAY.md): 17291.16 XP/h, 395.53 kills/h, 2.67 morts/h, niveau 10 en — h, 0 renaissance(s), 0 blocage(s)
- Économie/Combat: 296 kills, 2 morts, 339 compétences, 34 esquives, 4 achats, 976 or (croc-de-loup max ×13)

## Anomalies: aucune (0)

## Équilibrage : simulation du vrai moteur (seule elle juge)
- Scénario `solo` : `niveau-2` · `levels.2.minutes` = 1.31 (fourchette 0.5 à 1.1) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `niveau-4` · `levels.4.minutes` = 3.13 (fourchette 3.4 à 7.2) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `foule` : `foule-xp` · `xpPerHour` = 38429.09 (fourchette 21600 à 37800) → constante : bonus de groupe par contributeur, groupXpBonus (server/src/combat.ts) ; pas : ±0,05 ; `npm run sim -- --worlds 1 --bots 100 --hours 4 --seed 1 --stagger 60`
