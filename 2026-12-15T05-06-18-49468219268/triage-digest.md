# Digest Triage — 2026-12-15T05-06-18-49468219268
- Mode: `local` | Statut: `ok` | Besoin triage IA: **OUI** (mode=local)
- Couverture OK: mobsVisible, questAccepted, questDone, mobKilled, skillUsed, dodgeUsed, shopBought, damageTaken, potionUsed, itemSold, gearUpgraded, dailyAccepted, pingMeasured, inGameBots, ok | Manquante: bossEngaged
- Serveur `node`: uptime 902s, tick 17921, joueurs 3, bots 3, mobs 112, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick (temps mur, charge de la machine comprise): avg 0.35ms, max 6.11ms, lents 0, CPU 0.72 ms/tick, pic joueurs 7, WS invalides 0
- Équilibrage, indicatif (3 bot(s) de référence, 0.75 h-bot ; seule la simulation juge, docs/GAMEPLAY.md): 15599.29 XP/h, 589.68 kills/h, 0 morts/h, niveau 10 en — h, 0 renaissance(s), 0 blocage(s)
- Économie/Combat: 443 kills, 0 morts, 376 compétences, 28 esquives, 5 achats, 1006 or (croc-de-loup max ×19)

## Anomalies: aucune (0)

## Équilibrage : simulation du vrai moteur (seule elle juge)
- Scénario `solo` : tous les indicateurs mesurés sont dans leur fourchette.
- Scénario `foule` : tous les indicateurs mesurés sont dans leur fourchette.
