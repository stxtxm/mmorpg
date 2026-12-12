#!/usr/bin/env bash
# Checkpoint du travail d'un agent dev AI sur sa branche bot (ai/issue-N ou branche
# de la PR à corriger) : committe et pousse tout l'arbre dirty, sans ouvrir de PR.
#
# Pourquoi : avant ce script, un modèle tué par timeout (720 s) ou par le mur de
# quota Kilo laissait ses edits dans le worktree jetable du runner. La tentative
# suivante repartait bien de cet arbre, mais si toute la chaîne échouait, le run
# suivant supprimait même la branche distante : tout le travail était perdu
# (issue #128, run 48921961684 — 3 modèles tués à 720 s après des edits réels).
#
# Appelé par run-opencode.sh via OPENCODE_ATTEMPT_HOOK (après chaque tentative)
# et par ai-dev.yml en filet de sécurité après chaque passe.
#
# Env :
#   AI_TARGET_BRANCH   branche cible (défaut : branche courante si ai/*, sinon erreur)
#   AI_CHECKPOINT_LABEL contexte pour le message de commit (défaut : la branche)
#   GITHUB_RUN_ID      ajouté au message si présent
set -uo pipefail

git config user.name 'github-actions[bot]' 2>/dev/null || true
git config user.email '41898282+github-actions[bot]@users.noreply.github.com' 2>/dev/null || true

BRANCH="${AI_TARGET_BRANCH:-}"
CURRENT=$(git branch --show-current 2>/dev/null || true)

if [ -n "$CURRENT" ] && [[ "$CURRENT" == ai/* ]]; then
  # L'agent a créé/lui-même checkouté la branche bot : c'est elle la cible.
  BRANCH="$CURRENT"
fi
if [ -z "$BRANCH" ]; then
  BRANCH="$CURRENT"
fi
case "$BRANCH" in
  ''|master|main)
    echo "::warning::checkpoint : aucune branche bot sûre (branche='$BRANCH') — abandon, rien n'est poussé" >&2
    exit 1
    ;;
esac
# Ne jamais committer au nom du checkpoint sur une branche par défaut fraîchement
# checkoutée par actions/checkout (HEAD détaché sur master) sans cible explicite.
if [ -z "$CURRENT" ] && [ -z "${AI_TARGET_BRANCH:-}" ]; then
  echo "::warning::checkpoint : HEAD détaché et AI_TARGET_BRANCH absent — abandon" >&2
  exit 1
fi

if [ -z "$CURRENT" ]; then
  # HEAD détaché (checkout d'un événement issue) : basculer sur la branche cible.
  # Les modifications non commitées sont conservées si git peut les porter.
  git checkout -q -B "$BRANCH" || { echo "::warning::checkpoint : bascule vers $BRANCH impossible" >&2; exit 1; }
elif [ "$CURRENT" != "$BRANCH" ]; then
  git checkout -q "$BRANCH" || { echo "::warning::checkpoint : bascule vers $BRANCH impossible (arbre sale en conflit ?)" >&2; exit 1; }
fi

# git add -A respecte le `git update-index --assume-unchanged opencode.json` posé
# par ai-dev.yml : le opencode.json restauré du workflow ne sera pas committé.
git add -A
if git diff --cached --quiet; then
  echo "checkpoint : arbre propre sur $BRANCH, rien à pousser."
  exit 0
fi

LABEL="${AI_CHECKPOINT_LABEL:-$BRANCH}"
MSG="wip(ai): checkpoint ${LABEL}"
[ -n "${GITHUB_RUN_ID:-}" ] && MSG="${MSG} (run ${GITHUB_RUN_ID})"
git commit -qm "$MSG" || { echo "::warning::checkpoint : commit impossible" >&2; exit 1; }

push_once() {
  git push origin "HEAD:refs/heads/$BRANCH"
}

if push_once; then
  echo "checkpoint : $BRANCH poussée ($(git rev-parse --short HEAD)) — ${LABEL}"
  exit 0
fi

# La branche distante a avancé (run précédent / agent concurrent) : rebase, puis
# push. Force-with-lease uniquement sur les branches bot ai/* en dernier recours
# (conflit de rebase sur un travail intermédiaire jamais revu : la version locale,
# qui inclut tout ce que l'agent vient de produire, fait foi).
echo "::notice::checkpoint : push $BRANCH refusé, tentative de rebase sur origin/$BRANCH…"
if git fetch -q origin "$BRANCH" && git rebase -q "origin/$BRANCH" 2>/dev/null; then
  if push_once; then
    echo "checkpoint : $BRANCH rebasée et poussée ($(git rev-parse --short HEAD))."
    exit 0
  fi
else
  git rebase --abort 2>/dev/null || true
fi

if [[ "$BRANCH" == ai/* ]]; then
  echo "::warning::checkpoint : force-with-lease sur $BRANCH (branche bot, travail intermédiaire)"
  git push --force-with-lease origin "HEAD:refs/heads/$BRANCH" && exit 0
fi
echo "::error::checkpoint : impossible de pousser $BRANCH" >&2
exit 1
