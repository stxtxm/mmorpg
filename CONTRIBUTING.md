# Contributing

## Flow
1. `npm install`. 2. **Branche** depuis `master`. 3. `npm run ci`. 4. **PR vers `master`**. 5. **CI verte** + review. **Pas de push direct `master`.**
- Conventional-ish commits. TypeScript strict. Style existant. **FR** UI/docs. 
- **Tests** pour sync/movement/protocole. **Parité `applyMove`.** 
- **Secrets jamais** dans le repo. 

## Vérifier
`npm run ci`. `docs/TESTING.md`, `docs/ARCHITECTURE.md`, `AGENTS.md`. 

## Ne pas casser le contrat socket
`docs/PERF_SYNC.md`. 
