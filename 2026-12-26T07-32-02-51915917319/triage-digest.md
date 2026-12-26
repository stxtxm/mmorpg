# Digest Triage — 2026-12-26T07-32-02-51915917319
- Mode: `local` | Statut: `ok` | Besoin triage IA: **OUI** (mode=local)
- Couverture OK: mobsVisible, questAccepted, questDone, mobKilled, skillUsed, dodgeUsed, shopBought, damageTaken, potionUsed, itemSold, gearUpgraded, dailyAccepted, pingMeasured, inGameBots, ok | Manquante: bossEngaged
- Serveur `node`: uptime 902s, tick 17921, joueurs 3, bots 3, mobs 112, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick (temps mur, charge de la machine comprise): avg 0.41ms, max 6.82ms, lents 0, CPU 0.85 ms/tick, pic joueurs 7, WS invalides 0
- Équilibrage, indicatif (3 bot(s) de référence, 0.74 h-bot ; seule la simulation juge, docs/GAMEPLAY.md): 19659.29 XP/h, 483.91 kills/h, 10.81 morts/h, niveau 10 en — h, 0 renaissance(s), 0 blocage(s)
- Économie/Combat: 358 kills, 8 morts, 321 compétences, 59 esquives, 18 achats, 1178 or (croc-de-loup max ×17)

## Anomalies: aucune (0)

## Équilibrage : simulation du vrai moteur (seule elle juge)
- Scénario `solo` : `morts` · `deathsPerHour` = 18.81 (fourchette 0.5 à 3) → constante : voir les lignes par zone : assistRange du monstre de meute de la pire zone, sinon damage de son type le plus meurtrier (server/src/mobs.ts) ; pas : ±1 u, sinon ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `morts-lisiere` · `zones.lisiere.deathsPerHour` = 3.07 (fourchette ≤ 0) → constante : damage du sanglier (server/src/mobs.ts) ; pas : −1 ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `morts-bois-sombres` · `zones.bois-sombres.deathsPerHour` = 7.78 (fourchette ≤ 4) → constante : assistRange du loup gris, sinon damage du type le plus meurtrier de la zone (server/src/mobs.ts) ; pas : −1 u, sinon −10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `morts-falaises` · `zones.falaises.deathsPerHour` = 20.05 (fourchette ≤ 4) → constante : damage du type le plus meurtrier de la zone (server/src/mobs.ts) ; pas : −10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `morts-marais` · `zones.marais.deathsPerHour` = 30.13 (fourchette ≤ 4) → constante : damage du type le plus meurtrier de la zone (server/src/mobs.ts) ; pas : −10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `morts-cretes` · `zones.cretes.deathsPerHour` = 17.01 (fourchette ≤ 4) → constante : assistRange du lynx des neiges, sinon damage du type le plus meurtrier de la zone (server/src/mobs.ts) ; pas : −1 u, sinon −10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `pv-perdus-elite` · `mobs.griffe-blanche.hpLost` = 0.98 (fourchette 0.4 à 0.95) → constante : damage de l’élite (server/src/mobs.ts) ; pas : ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `niveau-3` · `levels.3.minutes` = 2.34 (fourchette 2.6 à 5.4) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `niveau-7` · `levels.7.minutes` = 6.77 (fourchette 9.5 à 19.7) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `niveau-11` · `levels.11.minutes` = 19.07 (fourchette 20.9 à 43.5) → constante : XP de la quête principale de ce niveau (server/src/gameplay.ts) ; si trois niveaux consécutifs dérivent, coefficient de xpToNext (server/src/combat.ts) ; pas : ±15 % ; ±10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `potions-achetees` · `potionsBoughtPerHour` = 24.96 (fourchette 3 à 15) → constante : prix de la potion utilisée à ce niveau (server/src/gameplay.ts) ; pas : ±15 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `solo` : `pile-max` · `maxStack` = 115 (fourchette ≤ 100) → constante : quantité de ce matériau au palier d’équipement concerné (server/src/gameplay.ts) ; pas : +20 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`
- Scénario `foule` : `foule-xp` · `xpPerHour` = 41902.16 (fourchette 21600 à 37800) → constante : bonus de groupe par contributeur, groupXpBonus (server/src/combat.ts) ; pas : ±0,05 ; `npm run sim -- --worlds 1 --bots 100 --hours 4 --seed 1 --stagger 60`
- Scénario `foule` : `foule-morts` · `deathsPerHour` = 3.73 (fourchette ≤ 3) → constante : assistRange du monstre de meute de la pire zone (server/src/mobs.ts) ; pas : −1 u ; `npm run sim -- --worlds 1 --bots 100 --hours 4 --seed 1 --stagger 60`
- Scénario `foule` : `foule-morts-par-zone` · `zones.landes.deathsPerHour` = 6.09 (fourchette ≤ 4) → constante : assistRange du monstre de meute de la zone, sinon damage du type le plus meurtrier (server/src/mobs.ts) ; pas : −1 u, sinon −10 % ; `npm run sim -- --worlds 1 --bots 100 --hours 4 --seed 1 --stagger 60`
- Scénario `foule` : `foule-morts-par-zone` · `zones.marais.deathsPerHour` = 5.17 (fourchette ≤ 4) → constante : assistRange du monstre de meute de la zone, sinon damage du type le plus meurtrier (server/src/mobs.ts) ; pas : −1 u, sinon −10 % ; `npm run sim -- --worlds 1 --bots 100 --hours 4 --seed 1 --stagger 60`
