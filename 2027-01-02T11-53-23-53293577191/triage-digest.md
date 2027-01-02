# Digest Triage — 2027-01-02T11-53-23-53293577191
- Mode: `local` | Statut: `ok` | Besoin triage IA: **OUI** (mode=local)
- Couverture OK: mobsVisible, questAccepted, questDone, mobKilled, skillUsed, dodgeUsed, shopBought, damageTaken, potionUsed, itemSold, gearUpgraded, dailyAccepted, pingMeasured, inGameBots, ok | Manquante: bossEngaged
- Serveur `node`: uptime 902s, tick 17919, joueurs 3, bots 3, mobs 171, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick (temps mur, charge de la machine comprise): avg 0.49ms, max 6.19ms, lents 0, CPU 0.93 ms/tick, pic joueurs 7, WS invalides 0
- Équilibrage, indicatif (3 bot(s) de référence, 0.75 h-bot ; seule la simulation juge, docs/GAMEPLAY.md): 12740.1 XP/h, 348.75 kills/h, 0 morts/h, niveau 10 en — h, 0 renaissance(s), 0 blocage(s)
- Économie/Combat: 262 kills, 0 morts, 198 compétences, 1 esquives, 9 achats, 1114 or (potion-soin max ×11)

## Anomalies: aucune (0)

## Équilibrage : simulation du vrai moteur (seule elle juge)
- Scénario `solo` : `niveau-4` · `levels.4.minutes` = 7.27 (fourchette 3.4 à 7.2) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `niveau-6` · `levels.6.minutes` = 13.8 (fourchette 6.5 à 13.5) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `part-quetes` · `questXpShare` = 0.46 (fourchette 0.2 à 0.45) → constante : XP des quêtes de la zone en défaut (server/src/gameplay.ts) ; pas : ±15 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `foule` : tous les indicateurs mesurés sont dans leur fourchette.
