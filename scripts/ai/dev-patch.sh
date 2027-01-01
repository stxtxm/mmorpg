#!/usr/bin/env bash
# Travail de l'agent dev, transporté d'un job à l'autre sous forme de patch (ai-dev.yml) :
#   start         (job llm, sans jeton)  pose l'arbre de départ et décrit sa situation (Markdown, stdout) ;
#   make <patch>  (job llm)              fige tout l'arbre de travail en un patch contre la base ;
#   push <patch>  (job publish)          valide le patch, le rejoue dans un index temporaire, committe, pousse.
# Pour le job publish, le patch est une donnée : jamais exécuté, jamais posé sur son disque.
#
# Branche de l'agent (ai/issue-N) : la base est master, et la branche est reconstruite à chaque passe en
# « master + un commit » (push --force-with-lease). Elle n'est donc ni en retard ni en conflit après le push,
# et le diff de la PR est exactement le patch. Autre branche (PR d'un humain confiée à l'agent) : la base
# est son head, le commit s'y ajoute sans rien réécrire, et master n'y est pas fusionné.
#
# Env : BASE (sha de master), BRANCH, BRANCH_SHA (head de la branche, vide si elle n'existe pas),
#       DRY_RUN (push : affiche le push sans le faire), GITHUB_RUN_ID.
set -euo pipefail

: "${BASE:?}" "${BRANCH:?}"
# Jamais la branche par défaut : le travail d'un agent n'y arrive que par une PR relue.
case "$BRANCH" in master|main) echo "::error::branche $BRANCH refusée" >&2; exit 2 ;; esac
BRANCH_SHA="${BRANCH_SHA:-}"
MAX_PATCH_BYTES=$((4 * 1024 * 1024))
export GIT_AUTHOR_NAME='github-actions[bot]' GIT_AUTHOR_EMAIL='41898282+github-actions[bot]@users.noreply.github.com'
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"

OWN=false
PATCH_BASE="$BRANCH_SHA"
if [[ "$BRANCH" =~ ^ai/issue-[0-9]+$ ]]; then
  OWN=true
  PATCH_BASE="$BASE"
fi
: "${PATCH_BASE:?branche $BRANCH inexistante}"

need_commit () {
  git cat-file -e "$1^{commit}" 2>/dev/null || git fetch -q origin "$1" 2>/dev/null || {
    echo "::error::commit $1 introuvable" >&2
    exit 1
  }
}

case "${1:-}" in
  start)
    need_commit "$PATCH_BASE"
    git checkout -q -B "$BRANCH" "$PATCH_BASE"
    if [ "$OWN" != "true" ]; then
      echo "- Branche \`$BRANCH\` : elle n'appartient pas à l'agent. Ajoute seulement ce qui est demandé ; master n'y est pas fusionné."
    elif [ -z "$BRANCH_SHA" ]; then
      echo "- Branche \`$BRANCH\` neuve, créée depuis le master actuel."
    else
      need_commit "$BRANCH_SHA"
      # Chaque PR ajoute son entrée en tête des notes de patch : garder les deux n'est pas un conflit.
      mkdir -p "$(git rev-parse --git-path info)"
      echo 'PATCH_NOTES.md merge=union' >> "$(git rev-parse --git-path info/attributes)"
      if git merge -q --squash "$BRANCH_SHA" >/dev/null 2>&1; then
        git diff --cached --quiet || git commit -qm "reprise du travail existant sur $BRANCH"
        echo "- Le travail déjà fait sur \`$BRANCH\` est dans ton arbre, reporté sur le master actuel (commit local, visible par \`git show --stat HEAD\`)."
      else
        echo "- **Conflit avec master** : le travail déjà fait sur \`$BRANCH\` a été reporté sur le master actuel, et ces fichiers portent des marqueurs de conflit (\`<<<<<<<\`, \`=======\`, \`>>>>>>>\`). Résous-les EN PREMIER en gardant l'intention des deux côtés, supprime les marqueurs, puis relance les tests :"
        # shellcheck disable=SC2016  # accents graves littéraux (Markdown)
        git diff --name-only --diff-filter=U | sed 's/^/  - `/; s/$/`/'
      fi
    fi
    ;;

  make)
    # Un modèle tué en pleine commande git peut laisser ce verrou : sans ce ménage, tout le travail serait perdu.
    rm -f "$(git rev-parse --git-dir)/index.lock"
    git add -A
    git diff --cached --binary --full-index --no-renames "$PATCH_BASE" > "${2:?fichier de patch}"
    ;;

  push)
    PATCH="${2:?fichier de patch}"
    # stdout = lignes pour $GITHUB_OUTPUT ; le journal part sur stderr.
    # pushed=same : rien de neuf, la branche porte déjà tout le travail. pushed=false : rien de publiable
    # (aucun travail, ou travail refusé) ; la passe ne compte alors jamais comme finie.
    none () {
      echo "::notice::rien à pousser sur $BRANCH : $2" >&2
      echo "pushed=$1"
      exit 0
    }
    [ -s "$PATCH" ] || none false "aucun patch (l'agent n'a rien modifié, ou le job llm n'a rien publié)"
    [ "$(wc -c < "$PATCH")" -le "$MAX_PATCH_BYTES" ] || none false "patch de plus de $((MAX_PATCH_BYTES / 1024 / 1024)) Mio"
    if grep -qE '^\+(<<<<<<<|>>>>>>>)( |$)' "$PATCH"; then none false "le patch contient des marqueurs de conflit non résolus"; fi

    need_commit "$PATCH_BASE"
    GIT_INDEX_FILE="$(mktemp -d)/index"
    export GIT_INDEX_FILE
    git read-tree "$PATCH_BASE"
    # GITHUB_TOKEN ne peut pas pousser de workflow : ces fichiers sont laissés de côté, le reste est publié.
    git apply --cached --whitespace=nowarn --exclude='.github/workflows/*' "$PATCH" >&2 || none false "le patch ne s'applique pas sur ${PATCH_BASE:0:8}"
    TREE=$(git write-tree)
    [ "$TREE" != "$(git rev-parse "$PATCH_BASE^{tree}")" ] || none false "aucune modification par rapport à la base"
    if [ "$OWN" = "true" ] && [ -n "$BRANCH_SHA" ]; then
      need_commit "$BRANCH_SHA"
      [ "$TREE" != "$(git rev-parse "$BRANCH_SHA^{tree}")" ] || none same "la branche porte déjà exactement ce travail"
      # L'arbre de départ de l'agent, recalculé ici : le travail existant reporté sur master, sans rien de plus.
      if SAME=$(git merge-tree --write-tree "$BASE" "$BRANCH_SHA" 2>/dev/null) && [ "$SAME" = "$TREE" ]; then
        none same "l'agent n'a rien ajouté au travail existant"
      fi
    fi

    COMMIT=$(git commit-tree "$TREE" -p "$PATCH_BASE" -m "feat(ai): travail de l'agent sur $BRANCH (run ${GITHUB_RUN_ID:-local})")
    ACT="$(dirname "$0")/act.sh"
    if [ "$OWN" = "true" ]; then
      # Bail : la branche doit être restée où `prepare` l'a lue (ou ne pas exister), sinon le push est refusé.
      "$ACT" git push -q --force-with-lease="refs/heads/$BRANCH:$BRANCH_SHA" origin "$COMMIT:refs/heads/$BRANCH" >&2
    else
      "$ACT" git push -q origin "$COMMIT:refs/heads/$BRANCH" >&2
    fi
    echo "pushed=true"
    echo "head=$COMMIT"
    ;;

  *)
    echo "usage : dev-patch.sh start | make <patch> | push <patch>" >&2
    exit 2
    ;;
esac
