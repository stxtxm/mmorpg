# Digest Triage — 2026-12-13T03-02-58-49059463868
- Mode: `local` | Statut: `ok` | Besoin triage IA: **OUI** (mode=local)
- Couverture OK: mobsVisible, questAccepted, questDone, mobKilled, skillUsed, shopBought, damageTaken, pingMeasured, inGameBots, ok | Manquante: dodgeUsed, potionUsed, bossEngaged
- Serveur `node`: uptime 902s, tick 17935, joueurs 3, bots 3, mobs 53, boss désactivé
- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.
- Perf tick: avg 0.25ms, max 2.27ms, lents 0, pic joueurs 7, WS invalides 0
- Économie/Combat: 1495 kills, 0 morts, 447 compétences, 73 esquives, 7 achats, 3003 or (defense-sanglier max ×188)

## Anomalies: aucune (0)

## Signaux système
- [info] `economy_item_hoarding`: Accumulation élevée d'objet (defense-sanglier jusqu'à ×188, total 448) (item=defense-sanglier, maxStack=188, totalGold=3003) → server/src/gameplay.ts, server/cloudflare/src/gameplay.ts
- [info] `combat_zero_deaths`: 1495 kills sans aucune mort de bot (15 min) (kills=1495, deaths=0, potionsUsed=40) → server/src/mobs.ts, server/src/combat.ts
