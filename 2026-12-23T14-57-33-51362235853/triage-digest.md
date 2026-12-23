# Digest Triage — 2026-12-23T14-57-33-51362235853
- Mode: `local` | Statut: `ok` | Besoin triage IA: **OUI** (mode=local)
- Couverture OK: mobsVisible, questAccepted, questDone, mobKilled, skillUsed, dodgeUsed, shopBought, damageTaken, potionUsed, itemSold, gearUpgraded, dailyAccepted, pingMeasured, inGameBots, ok | Manquante: bossEngaged
- Serveur `node`: uptime 902s, tick 17925, joueurs 3, bots 3, mobs 113, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick (temps mur, charge de la machine comprise): avg 0.35ms, max 4.78ms, lents 0, CPU 0.73 ms/tick, pic joueurs 7, WS invalides 0
- Équilibrage, indicatif (3 bot(s) de référence, 0.75 h-bot ; seule la simulation juge, docs/GAMEPLAY.md): 16853.12 XP/h, 499.16 kills/h, 0 morts/h, niveau 10 en — h, 0 renaissance(s), 0 blocage(s)
- Économie/Combat: 375 kills, 0 morts, 357 compétences, 29 esquives, 4 achats, 1379 or (croc-de-loup max ×11)

## Anomalies: aucune (0)

## Équilibrage : simulation du vrai moteur (seule elle juge)
- Scénario `solo` : `niveau-2` · `levels.2.minutes` = 1.16 (fourchette 0.5 à 1.1) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `niveau-4` · `levels.4.minutes` = 3.02 (fourchette 3.4 à 7.2) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `niveau-9` · `levels.9.minutes` = 9.14 (fourchette 9.8 à 20.3) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `foule` : tous les indicateurs mesurés sont dans leur fourchette.
