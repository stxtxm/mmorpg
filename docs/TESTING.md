# Testing

## Local
```
npm install
npm run ci          # typecheck + build + vitest + test WS serveur  (gate CI)
npm run typecheck   # client + serveur Node
npm run build       # client(PWA) + serveur
npm test            # vitest
npm run test:server-ci
```
- **Unitaires (vitest)** : `tests/sync.test.ts` (movement, facing, réconciliation, interpolation), `tests/parity.test.ts` (**parité applyMove client↔Node↔CF** + constantes). 
- **Intégration WS réelle** : `tests/server-ws.mjs` (+ `scripts/test-server-ci.mjs` spawn/kill) : `welcome`, `state`, `serverTime`, `tick`, `ackSeq` avancé, sanitisation. 
- **CF** : `server/cloudflare` typecheck + **empirique WSS** `welcome/state/ackSeq`. (pas de runtime CF en CI sans secret). 

## Non vérifié ici
**Rendu visuel/latence navigateur** (pas d'environnement graphique) ; FPS/GPU ; CF runtime déployé (testé empiriquement). CI vérifie build+tests, pas pixels ni FPS.

## CI (GitHub Actions)
`.github/workflows/ci.yml` sur PR + `master`. Voir `docs/DEPLOY.md`. 
