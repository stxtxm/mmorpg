// Contenu généré pour les premiers niveaux (aucun asset externe, reproductible). "Remplace l'équipe créative" pour du procédural.
import { generateLevelPlan, type LevelPlan } from '../asset-gen';

export const LEVEL_1: LevelPlan = generateLevelPlan(1337, 50);

export const LEVEL_2: LevelPlan = {
  ...generateLevelPlan(2024, 50),
  id: 'level-2',
  name: 'Niveau 2 — Lisière sombre',
  spawn: { x: 0, z: 4 },
  objectives: [
    { id: 'obj-reach', text: 'Atteins la lisière.', optional: false },
    { id: 'obj-explore', text: 'Explore la zone.', optional: true },
  ],
};

export const LEVELS: LevelPlan[] = [LEVEL_1, LEVEL_2];
