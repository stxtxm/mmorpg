## Résumé corrections PR #365 - équilibrage deathsPerHour

- Changement de constante : rayon d'assistance (`assistRange`) du Loup de brume ramené de 2 à 1 unité (`server/src/mobs.ts` + copie identique `server/cloudflare/src/mobs.ts`) pour réduire `deathsPerHour` (scenario solo) dans la fourchette 0,5 à 3.
- Dégâts du Loup de brume ramenés de 11 à 10 (−10 %, un pas) dans `server/src/mobs.ts` et copie identique `server/cloudflare/src/mobs.ts` pour réduire encore les morts par heure.
- Tests de régression mis à jour (`tests/mobs.test.ts`) et documentation `docs/GAMEPLAY.md` ajustée.
- Vérifications lancées : `npm run typecheck` ✓, `npx vitest run` (566 tests ✓), `npm run ci` ✓, `npm run test:server-ci` ✓.
