# Digest Triage — 2026-12-14T07-53-31-49239067052
- Mode: `local` | Statut: `ok` | Besoin triage IA: **OUI** (mode=local)
- Couverture OK: mobsVisible, questAccepted, questDone, mobKilled, skillUsed, dodgeUsed, shopBought, damageTaken, potionUsed, itemSold, gearUpgraded, dailyAccepted, pingMeasured, inGameBots, ok | Manquante: bossEngaged
- Serveur `node`: uptime 902s, tick 17930, joueurs 3, bots 3, mobs 113, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick (temps mur, charge de la machine comprise): avg 0.29ms, max 6.73ms, lents 0, CPU 0.55 ms/tick, pic joueurs 7, WS invalides 0
- Équilibrage, indicatif (3 bot(s) de référence, 0.75 h-bot ; seule la simulation juge, docs/GAMEPLAY.md): 14790.02 XP/h, 459.32 kills/h, 0 morts/h, niveau 10 en — h, 0 renaissance(s), 0 blocage(s)
- Économie/Combat: 345 kills, 0 morts, 354 compétences, 47 esquives, 3 achats, 780 or (croc-de-loup max ×20)

## Anomalies: aucune (0)

## Équilibrage : simulation du vrai moteur (seule elle juge)
- Scénario `solo` : tous les indicateurs mesurés sont dans leur fourchette.
- Scénario `foule` : tous les indicateurs mesurés sont dans leur fourchette.
