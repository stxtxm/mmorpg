# Digest Triage — 2026-12-10T08-24-31-48504291682-collect
- Mode: `collect` | Statut: `error` | Besoin triage IA: **OUI** (fatal_error, status=error, new_anomalies:1)
- Latence endpoint: **37 ms**
- Erreur fatale: `HTTP 500`
- Couverture OK: aucune | Manquante: inGameBots, ok

## Anomalies dédupliquées
- [critical] `endpoint_unreachable` (×1, fp=`endpoint_unreachable:https://mmorpg-socket.sitizstorm.workers.dev/bots/report (http #`): https://mmorpg-socket.sitizstorm.workers.dev/bots/report (HTTP 500) → fichiers: scripts/bots/run.mjs, scripts/bots/collect.mjs
