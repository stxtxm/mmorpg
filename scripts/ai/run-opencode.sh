#!/usr/bin/env bash
# Lance `opencode run` sur des modèles gratuits, avec :
#   - une chaîne de repli : modèles opencode Zen, puis providers SANS clé API
#     (BlockRun, Kilo Gateway) quand le quota anonyme Zen est épuisé ;
#   - un timeout par tentative (OPENCODE_TIMEOUT_MIN) ;
#   - un passage immédiat au provider suivant dès que l'un refuse (quota,
#     modèle retiré, auth) — sauf si toute la fin de la chaîne dépend du même
#     provider : on retente alors le même modèle après une pause.
# Point d'entrée partagé de ai-triage / ai-dev / ai-review.
set -uo pipefail

# Modèles opencode Zen (`provider/modèle`). SubQ Savant 1.4 Free est le modèle
# principal ; big-pickle, nemotron et iceman servent de repli (un modèle gratuit
# peut rester figé ou être retiré du roster). OPENCODE_MODEL (variable de repo)
# passe en tête de chaîne, OPENCODE_MODELS la remplace.
DEFAULT_CHAIN="opencode/subq-savant-1.4-free opencode/big-pickle opencode/nemotron-3.5-lightning-free opencode/iceman-free"
# Repli sans clé (voir opencode.json) : le quota gratuit Zen est compté par IP
# sortante, donc souvent déjà épuisé sur les runners GitHub partagés. Ces
# providers répondent sans compte ni secret ; OPENCODE_KEYLESS=0 les retire.
KEYLESS_CHAIN="blockrun/nvidia/nemotron-3.5-bolt blockrun/poolside/laguna-xs-2.1 kilo-free/openrouter/free"
if [ -n "${OPENCODE_MODELS:-}" ]; then
  CHAIN="$OPENCODE_MODELS"
elif [ -n "${OPENCODE_MODEL:-}" ]; then
  CHAIN="$OPENCODE_MODEL $(echo "$DEFAULT_CHAIN" | tr ' ' '\n' | grep -vx -- "$OPENCODE_MODEL" | tr '\n' ' ')"
else
  CHAIN="$DEFAULT_CHAIN"
fi
if [ "${OPENCODE_KEYLESS:-1}" != "0" ] && ! echo "$CHAIN" | grep -qE '^(blockrun|kilo-free)/'; then
  CHAIN="$CHAIN $KEYLESS_CHAIN"
fi
# Espaces ou retours à la ligne comme séparateurs.
read -r -a MODELS <<< "$(echo "$CHAIN" | tr -s ' \n' ' ')"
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
PROMPT=${PROMPT//'${DEV_RETRY}'/${DEV_RETRY:-0}}
PROMPT=${PROMPT//'${REPORT_NAME}'/${REPORT_NAME:-}}

# Refus côté provider : inutile d'attendre le timeout ni d'essayer les autres
# modèles (même provider, même quota). On s'arrête tout de suite.
# Refus transitoires seulement : les erreurs permanentes (modèle/provider
# inconnu, pays non couvert, clé invalide) ne sont pas retentées.
LIMIT_RE='Free usage limit reached|Free tier rate limit|Free model capacity exhausted|retry shortly|Usage limit|rate limit|quota'

# Pas de --print-logs (logs verbeux, et flags différents entre 1.x et 2.x).
# Redirection vers un fichier plutôt qu'un pipe vers tee : si opencode laisse
# un process enfant détaché avec stdout ouvert, le pipe bloquerait le step.
# `--auto` : approuve les permissions non explicitement refusées ; sans lui,
# les tools restent bloqués en non interactif.
# Le quota gratuit Zen est partagé par IP et se réinitialise par fenêtre :
# réessayer le même modèle après une pause suffit presque toujours (le triage
# du 08/12 est passé juste après l'échec du run voisin). On ne retente que si
# plus aucun autre provider ne suit dans la chaîne (sinon on bascule dessus).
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
    PROVIDER=${MODEL%%/*}
    if grep -qE "$LIMIT_RE" /tmp/opencode-run.log; then
      LIMITED=1
      # Un autre provider reste dans la chaîne : sauter tout de suite dessus,
      # inutile d'attendre. Sinon (même quota pour toute la fin) : on retente.
      if [ "$n" -ge "${#MODELS[@]}" ] || \
         ! printf '%s\n' "${MODELS[@]:$n}" | grep -qE -v "^$PROVIDER/"; then
        if [ "$tries" -lt "$LIMIT_RETRIES" ]; then
          tries=$((tries + 1))
          echo "::warning::quota gratuit épuisé pour $MODEL, nouvel essai dans ${LIMIT_WAIT}s ($tries/$LIMIT_RETRIES)"
          sleep "$LIMIT_WAIT"
          continue
        fi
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
  echo "::error::quota gratuit épuisé pour tous les modèles testés ($CHAIN) — relancer le workflow plus tard, ou ajouter une clé d'un provider à tiers gratuit (GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY…) et placer son modèle en tête de OPENCODE_MODELS"
else
  echo "::error::opencode : échec de la chaîne complète ($CHAIN)"
fi
exit 1
