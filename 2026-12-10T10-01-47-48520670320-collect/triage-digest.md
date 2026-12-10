# Digest Triage — 2026-12-10T10-01-47-48520670320-collect
- Mode: `collect` | Statut: `error` | Besoin triage IA: **OUI** (fatal_error, status=error, new_anomalies:1)
- Latence endpoint: **27 ms**
- Erreur fatale: `HTTP 503`
- Couverture OK: aucune | Manquante: inGameBots, ok

## Anomalies dédupliquées
- [critical] `endpoint_unreachable` (×1, fp=`endpoint_unreachable:https://mmorpg-socket.sitizstorm.workers.dev/bots/report (http #`): https://mmorpg-socket.sitizstorm.workers.dev/bots/report (HTTP 503) → fichiers: scripts/bots/run.mjs, scripts/bots/collect.mjs
