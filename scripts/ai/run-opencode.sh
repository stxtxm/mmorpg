#!/usr/bin/env bash
# Lance `opencode run` sur des modèles gratuits (opencode Zen) avec :
#   - une chaîne de repli (big-pickle → nemotron → iceman) ;
#   - un timeout par tentative (OPENCODE_TIMEOUT_MIN) ;
#   - un arrêt immédiat si le provider refuse (quota, modèle retiré, auth).
# Point d'entrée partagé de ai-triage / ai-dev / ai-review.
set -uo pipefail

# Chaîne de modèles (`provider/modèle`). Big-pickle est le plus complet mais
# peut rester figé ; nemotron et iceman concluent plus vite. OPENCODE_MODEL
# (variable de repo) passe en tête de chaîne, OPENCODE_MODELS la remplace.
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
[ "$MAX_ATTEMPTS" -ge 1 ] 2>/dev/null || MAX_ATTEMPTS=${#MODELS[@]}
ATTEMPTS=$(( MAX_ATTEMPTS < ${#MODELS[@]} ? MAX_ATTEMPTS : ${#MODELS[@]} ))
# Durée maximale d'une tentative, en minutes (surchargée par les workflows).
TIMEOUT_MIN="${OPENCODE_TIMEOUT_MIN:-25}"
TIMEOUT_S=$(( ${TIMEOUT_MIN%.*} * 60 ))
[ "$TIMEOUT_S" -ge 1 ] 2>/dev/null || TIMEOUT_S=1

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

# Refus côté provider : inutile d'attendre le timeout ni d'essayer les autres
# modèles (même provider, même quota). On s'arrête tout de suite.
LIMIT_RE='Free usage limit reached|Usage limit|rate limit|quota|Model is unavailable|not available in your country|Model unavailable|Unauthorized|invalid api key'

# Pas de --print-logs (logs verbeux, et flags différents entre 1.x et 2.x).
# Redirection vers un fichier plutôt qu'un pipe vers tee : si opencode laisse
# un process enfant détaché avec stdout ouvert, le pipe bloquerait le step.
# `--auto` : approuve les permissions non explicitement refusées ; sans lui,
# les tools restent bloqués en non interactif.
# Le quota gratuit Zen est partagé par IP et se réinitialise par fenêtre :
# réessayer le même modèle après une pause suffit presque toujours (le triage
# du 08/12 est passé juste après l'échec du run voisin). On retente donc avant
# de basculer sur le modèle suivant.
LIMIT_RETRIES=${OPENCODE_LIMIT_RETRIES:-2}
LIMIT_WAIT=${OPENCODE_LIMIT_WAIT:-90}
[ "$LIMIT_RETRIES" -ge 0 ] 2>/dev/null || LIMIT_RETRIES=2
[ "$LIMIT_WAIT" -ge 1 ] 2>/dev/null || LIMIT_WAIT=90
LIMITED=0
n=0
for MODEL in "${MODELS[@]}"; do
  n=$((n + 1))
  [ "$n" -gt "$ATTEMPTS" ] && break
  tries=0
  while :; do
    echo "::group::opencode run -m $MODEL (modèle $n/$ATTEMPTS, timeout ${TIMEOUT_S} s)"
    rm -f /tmp/opencode-run.log
    timeout -k 30 "$TIMEOUT_S" \
      opencode run --auto -m "$MODEL" "$PROMPT" \
      > /tmp/opencode-run.log 2>&1
    status=$?
    tail -n 80 /tmp/opencode-run.log
    echo "::endgroup::"
    if [ "$status" -eq 0 ]; then
      break
    fi
    if grep -qE "$LIMIT_RE" /tmp/opencode-run.log; then
      LIMITED=1
      if [ "$tries" -lt "$LIMIT_RETRIES" ]; then
        tries=$((tries + 1))
        echo "::warning::quota gratuit épuisé pour $MODEL, nouvel essai dans ${LIMIT_WAIT}s ($tries/$LIMIT_RETRIES)"
        sleep "$LIMIT_WAIT"
        continue
      fi
    fi
    break
  done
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

if [ "$LIMITED" -eq 1 ]; then
  echo "::error::quota gratuit opencode épuisé pour tous les modèles testés ($CHAIN) — le quota anonyme Zen est partagé et se réinitialise par fenêtre, relancer le workflow plus tard"
else
  echo "::error::opencode : échec de la chaîne complète ($CHAIN)"
fi
exit 1
