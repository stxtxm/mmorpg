#!/usr/bin/env bash
# Lance `opencode run` sur un modèle gratuit (opencode Zen) avec des retries courts.
# Les modèles gratuits sont instables : on partage ici la même stratégie pour
# ai-triage / ai-dev / ai-review.
set -uo pipefail

# Modèle opencode (`provider/modèle`), surchargeable via la variable de repo
# OPENCODE_MODEL. Big-pickle est le défaut ; les autres modèles gratuits du
# roster Zen (iceman-free, nemotron-3.5-lightning-free, deepseek-v4.1-flash-free…)
# peuvent être testés sans clé API.
MODEL="${OPENCODE_MODEL:-opencode/big-pickle}"
PROMPT_FILE="${1:?prompt file requis}"
ATTEMPTS="${OPENCODE_ATTEMPTS:-2}"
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

# Redirection vers un fichier (pas de pipe vers tee) : si opencode laisse un
# process enfant détaché avec stdout ouvert, un pipe bloquerait le step alors
# que le modèle a terminé.
# `--auto` : approuve automatiquement les permissions non explicitement refusées
# (en CI non interactive, sans lui les tools edit/bash restent bloqués).
for i in $(seq 1 "$ATTEMPTS"); do
  echo "::group::opencode run -m $MODEL (tentative $i/$ATTEMPTS, timeout ${TIMEOUT_S} s)"
  rm -f /tmp/opencode-run.log
  timeout -k 30 "$TIMEOUT_S" \
    opencode run --auto --print-logs --log-level warn -m "$MODEL" "$PROMPT" \
    > /tmp/opencode-run.log 2>&1
  status=$?
  tail -n 80 /tmp/opencode-run.log
  echo "::endgroup::"
  if [ "$status" -eq 0 ]; then
    cp /tmp/opencode-run.log /tmp/opencode-run.ok.log
    exit 0
  fi
  if [ "$status" -eq 124 ] || [ "$status" -eq 137 ]; then
    echo "::warning::opencode ($MODEL) bloqué > ${TIMEOUT_S} s (tentative $i/$ATTEMPTS)"
  else
    echo "::warning::opencode ($MODEL) a échoué (code $status, tentative $i/$ATTEMPTS)"
  fi
  # Tue les enfants éventuellement détachés par opencode (service local).
  pkill -f "opencode run --auto --print-logs --log-level warn -m $MODEL" 2>/dev/null || true
  [ "$i" -lt "$ATTEMPTS" ] && sleep 10
done

echo "::error::opencode ($MODEL) a échoué après $ATTEMPTS tentative(s)"
exit 1
