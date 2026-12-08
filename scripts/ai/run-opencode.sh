#!/usr/bin/env bash
# Lance `opencode run` sur des modèles gratuits (opencode Zen), avec un timeout
# par tentative et une chaîne de repli : si un modèle bloque ou échoue, on passe
# au suivant. Point d'entrée partagé de ai-triage / ai-dev / ai-review.
set -uo pipefail

# Chaîne de modèles opencode (`provider/modèle`), testée sur ce repo (review de
# la PR #32) : big-pickle est le plus complet mais peut rester bloqué longtemps ;
# nemotron-3.5-lightning-free et iceman-free concluent vite. deepseek-v4.1-flash-free
# est trop lent, tidepool/tinsel sont KO (indisponible / hors zone). OPENCODE_MODEL
# (variable de repo) impose le premier modèle ; OPENCODE_MODELS impose la chaîne.
DEFAULT_CHAIN="opencode/big-pickle opencode/nemotron-3.5-lightning-free opencode/iceman-free"
if [ -n "${OPENCODE_MODELS:-}" ]; then
  CHAIN="$OPENCODE_MODELS"
elif [ -n "${OPENCODE_MODEL:-}" ]; then
  CHAIN="$OPENCODE_MODEL $(echo "$DEFAULT_CHAIN" | tr ' ' '\n' | grep -vx -- "$OPENCODE_MODEL" | tr '\n' ' ')"
else
  CHAIN="$DEFAULT_CHAIN"
fi
read -r -a MODELS <<< "$CHAIN"
PROMPT_FILE="${1:?prompt file requis}"
MAX_ATTEMPTS=${OPENCODE_ATTEMPTS:-0}
[ "$MAX_ATTEMPTS" -ge 1 ] || MAX_ATTEMPTS=${#MODELS[@]}
ATTEMPTS=$(( MAX_ATTEMPTS < ${#MODELS[@]} ? MAX_ATTEMPTS : ${#MODELS[@]} ))
# Durée maximale d'une tentative, en minutes (surchargée par les workflows).
TIMEOUT_MIN="${OPENCODE_TIMEOUT_MIN:-25}"
TIMEOUT_S=$(( ${TIMEOUT_MIN%.*} * 60 ))
[ "$TIMEOUT_S" -ge 1 ] || TIMEOUT_S=1

if [ ! -f "$PROMPT_FILE" ]; then
  echo "::error::prompt introuvable : $PROMPT_FILE"
  exit 1
fi

PROMPT=$(cat "$PROMPT_FILE")
# Les prompts contiennent ${PR_NUMBER} / ${ISSUE_NUMBER} / ${REPORT_NAME} : on
# substitue leurs valeurs ici, car opencode ne les interprète pas.
PROMPT=${PROMPT//'${PR_NUMBER}'/${PR_NUMBER:-}}
PROMPT=${PROMPT//'${ISSUE_NUMBER}'/${ISSUE_NUMBER:-}}
PROMPT=${PROMPT//'${REPORT_NAME}'/${REPORT_NAME:-}}

# Pas de --print-logs : les logs verbeux gonflent le fichier pour rien, et les
# flags diffèrent entre 1.x et 2.x. Redirection vers un fichier (pas de pipe vers
# tee) : si opencode laisse un
# process enfant détaché avec stdout ouvert, un pipe bloquerait le step alors
# que le modèle a terminé.
# `--auto` : approuve automatiquement les permissions non explicitement refusées
# (en CI non interactive, sans lui les tools edit/bash restent bloqués).
n=0
for MODEL in "${MODELS[@]}"; do
  n=$((n + 1))
  [ "$n" -gt "$ATTEMPTS" ] && break
  echo "::group::opencode run -m $MODEL (modèle $n/$ATTEMPTS, timeout ${TIMEOUT_S} s)"
  rm -f /tmp/opencode-run.log
  timeout -k 30 "$TIMEOUT_S" \
    opencode run --auto -m "$MODEL" "$PROMPT" \
    > /tmp/opencode-run.log 2>&1
  status=$?
  tail -n 80 /tmp/opencode-run.log
  echo "::endgroup::"
  if [ "$status" -eq 0 ]; then
    cp /tmp/opencode-run.log /tmp/opencode-run.ok.log
    echo "opencode ($MODEL) terminé (modèle $n/$ATTEMPTS)"
    exit 0
  fi
  if [ "$status" -eq 124 ] || [ "$status" -eq 137 ]; then
    echo "::warning::opencode ($MODEL) bloqué > ${TIMEOUT_S} s"
  else
    echo "::warning::opencode ($MODEL) a échoué (code $status)"
  fi
  # Tue les enfants éventuellement détachés par opencode (service local).
  pkill -f "opencode run --auto -m $MODEL" 2>/dev/null || true
done

echo "::error::opencode : échec de la chaîne complète ($CHAIN)"
exit 1
