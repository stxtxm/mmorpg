#!/usr/bin/env bash
# Lance `opencode run` sur des modèles gratuits, avec :
#   - une chaîne de repli : modèles opencode Zen, puis providers SANS clé API
#     (BlockRun, Kilo Gateway) quand le quota anonyme Zen est épuisé ;
#   - un timeout par tentative (OPENCODE_TIMEOUT_MIN) ;
#   - une détection rapide d'inactivité (OPENCODE_IDLE_S) : si le flux stdout/stderr
#     reste muet > N s (modèle gratuit figé), on bascule aussitôt sur le modèle suivant
#     au lieu d'attendre 15-30 min ;
#   - une détection instantanée de quota/rate-limit dans le log avant même la fin du timeout.
# Point d'entrée partagé de ai-triage / ai-dev / ai-review.
set -uo pipefail

# Chaîne par défaut priorisant les modèles gratuits sans clé les plus rapides/fiables
# avec tool_calls vérifiés (BlockRun + Kilo Gateway), puis repli Zen.
DEFAULT_CHAIN="blockrun/poolside/laguna-xs-2.1 blockrun/nvidia/nemotron-3.5-bolt kilo-free/nvidia/nemotron-3.5-lightning:free blockrun/nvidia/nemotron-3-super-120b kilo-free/nvidia/nemotron-3-ultra-550b-a55b:free blockrun/nvidia/minimax-m3.1-flash kilo-free/openrouter/free opencode/big-pickle"
KEYLESS_CHAIN="blockrun/poolside/laguna-xs-2.1 blockrun/nvidia/nemotron-3.5-bolt kilo-free/nvidia/nemotron-3.5-lightning:free blockrun/nvidia/nemotron-3-super-120b kilo-free/openrouter/free"

if [ -n "${OPENCODE_MODELS:-}" ]; then
  CHAIN="$OPENCODE_MODELS"
elif [ -n "${OPENCODE_MODEL:-}" ]; then
  CHAIN="$OPENCODE_MODEL $(echo "$DEFAULT_CHAIN" | tr ' ' '\n' | grep -vx -- "$OPENCODE_MODEL" | tr '\n' ' ')"
else
  CHAIN="$DEFAULT_CHAIN"
fi
if [ "${OPENCODE_KEYLESS:-1}" != "0" ] && ! echo "$CHAIN" | grep -qE '(^|[[:space:]])(blockrun|kilo-free)/'; then
  CHAIN="$CHAIN $KEYLESS_CHAIN"
fi

read -r -a MODELS <<< "$(echo "$CHAIN" | tr -s ' \n' ' ')"
PROMPT_FILE="${1:?prompt file requis}"
MAX_ATTEMPTS=${OPENCODE_ATTEMPTS:-0}
[ "$MAX_ATTEMPTS" -ge 1 ] 2>/dev/null || MAX_ATTEMPTS=${#MODELS[@]}
ATTEMPTS=$(( MAX_ATTEMPTS < ${#MODELS[@]} ? MAX_ATTEMPTS : ${#MODELS[@]} ))

TIMEOUT_MIN="${OPENCODE_TIMEOUT_MIN:-15}"
TIMEOUT_S=$(( ${TIMEOUT_MIN%.*} * 60 ))
[ "$TIMEOUT_S" -ge 10 ] 2>/dev/null || TIMEOUT_S=60

# Temps max sans croissance du fichier log avant de considérer le modèle figé.
IDLE_S="${OPENCODE_IDLE_S:-150}"
[ "$IDLE_S" -ge 15 ] 2>/dev/null || IDLE_S=150

if [ ! -f "$PROMPT_FILE" ]; then
  echo "::error::prompt introuvable : $PROMPT_FILE"
  exit 1
fi

PROMPT=$(cat "$PROMPT_FILE")
PROMPT=${PROMPT//'${PR_NUMBER}'/${PR_NUMBER:-}}
PROMPT=${PROMPT//'${ISSUE_NUMBER}'/${ISSUE_NUMBER:-}}
PROMPT=${PROMPT//'${DEV_RETRY}'/${DEV_RETRY:-0}}
PROMPT=${PROMPT//'${REPORT_NAME}'/${REPORT_NAME:-}}
PROMPT=${PROMPT//'${CONTEXT_FILE}'/${CONTEXT_FILE:-}}

# Identifier les diagnostics opencode, pas le texte produit par les outils (git log, etc.).
LIMIT_RE='^(Error:|!?[[:space:]]*retrying([[:space:]]*\([^)]*\))?:).*(Free usage limit reached|Free tier rate limit|Free model capacity exhausted|usage limit (reached|exceeded)|rate limit(ed| (reached|exceeded))|too many requests|quota (exhausted|exceeded)|insufficient_quota|HTTP 429)'

has_provider_limit() {
  LC_ALL=C sed -E 's/\x1b\[[0-9;]*m//g' /tmp/opencode-run.log | grep -iE "$LIMIT_RE" >/dev/null
}
LIMIT_RETRIES=${OPENCODE_LIMIT_RETRIES:-1}
LIMIT_WAIT=${OPENCODE_LIMIT_WAIT:-20}
[ "$LIMIT_RETRIES" -ge 0 ] 2>/dev/null || LIMIT_RETRIES=1
[ "$LIMIT_WAIT" -ge 1 ] 2>/dev/null || LIMIT_WAIT=20

kill_tree() {
  local pid=$1
  kill -TERM "$pid" 2>/dev/null || true
  sleep 1
  kill -KILL "$pid" 2>/dev/null || true
}

run_with_watchdog() {
  local model=$1
  rm -f /tmp/opencode-run.log
  : > /tmp/opencode-run.log

  local start_ts last_growth_ts now last_size cur_size elapsed idle
  start_ts=$(date +%s)
  last_growth_ts=$start_ts
  last_size=0

  opencode run --auto -m "$model" "$PROMPT" > /tmp/opencode-run.log 2>&1 < /dev/null &
  local pid=$!
  local reason=""

  while kill -0 "$pid" 2>/dev/null; do
    sleep 2
    now=$(date +%s)
    elapsed=$((now - start_ts))
    cur_size=$(wc -c < /tmp/opencode-run.log 2>/dev/null || echo 0)
    if [ "$cur_size" -gt "$last_size" ]; then
      last_size=$cur_size
      last_growth_ts=$now
    fi
    idle=$((now - last_growth_ts))

    if has_provider_limit; then
      reason="quota"
      kill_tree "$pid"
      wait "$pid" 2>/dev/null || true
      return 75
    fi
    if [ "$elapsed" -ge "$TIMEOUT_S" ]; then
      reason="timeout"
      kill_tree "$pid"
      wait "$pid" 2>/dev/null || true
      return 124
    fi
    if [ "$idle" -ge "$IDLE_S" ]; then
      reason="idle"
      echo "" >> /tmp/opencode-run.log
      echo "[watchdog] aucune sortie depuis ${idle}s — abandon du modèle $model" >> /tmp/opencode-run.log
      kill_tree "$pid"
      wait "$pid" 2>/dev/null || true
      return 125
    fi
  done

  wait "$pid"
  return $?
}

LIMITED=0
EXHAUSTED_PROVIDERS=" "
n=0
for MODEL in "${MODELS[@]}"; do
  n=$((n + 1))
  [ "$n" -gt "$ATTEMPTS" ] && break
  PROVIDER=${MODEL%%/*}
  if [[ "$EXHAUSTED_PROVIDERS" == *" $PROVIDER "* ]] && \
     [ "$n" -lt "$ATTEMPTS" ] && \
     printf '%s\n' "${MODELS[@]:$n:$((ATTEMPTS - n))}" | grep -qE -v "^$PROVIDER/"; then
    echo "::notice::provider $PROVIDER déjà saturé sur cette exécution — saut immédiat de $MODEL"
    continue
  fi
  tries=0
  while :; do
    t0=$(date +%s)
    echo "::group::opencode run -m $MODEL (modèle $n/$ATTEMPTS, timeout ${TIMEOUT_S}s, idle ${IDLE_S}s)"
    run_with_watchdog "$MODEL"
    status=$?
    elapsed=$(( $(date +%s) - t0 ))
    tail -n 80 /tmp/opencode-run.log
    echo "::endgroup::"

    if [ "$status" -eq 0 ]; then
      break
    fi

    if [ "$status" -eq 75 ] || has_provider_limit; then
      LIMITED=1
      EXHAUSTED_PROVIDERS="${EXHAUSTED_PROVIDERS}${PROVIDER} "
      if [ "$n" -ge "$ATTEMPTS" ] || \
         ! printf '%s\n' "${MODELS[@]:$n:$((ATTEMPTS - n))}" | grep -qE -v "^$PROVIDER/"; then
        if [ "$tries" -lt "$LIMIT_RETRIES" ]; then
          tries=$((tries + 1))
          echo "::warning::quota gratuit épuisé pour $MODEL (${elapsed}s), nouvel essai dans ${LIMIT_WAIT}s ($tries/$LIMIT_RETRIES)"
          sleep "$LIMIT_WAIT"
          continue
        fi
      fi
    fi
    break
  done

  if [ "$status" -eq 0 ]; then
    cp /tmp/opencode-run.log /tmp/opencode-run.ok.log
    printf '{"model":"%s","elapsedSec":%d,"attempt":%d,"totalModels":%d}\n' "$MODEL" "$elapsed" "$n" "$ATTEMPTS" > /tmp/opencode-meta.json
    echo "opencode ($MODEL) terminé en ${elapsed}s (modèle $n/$ATTEMPTS)"
    exit 0
  fi

  if [ "$status" -eq 124 ]; then
    echo "::warning::opencode ($MODEL) timeout > ${TIMEOUT_S}s"
  elif [ "$status" -eq 125 ]; then
    echo "::warning::opencode ($MODEL) figé sans sortie > ${IDLE_S}s — bascule rapide"
  else
    echo "::warning::opencode ($MODEL) a échoué (code $status, ${elapsed}s)"
  fi
  pkill -f "opencode run --auto -m $MODEL" 2>/dev/null || true
done

if [ "$LIMITED" -eq 1 ]; then
  echo "::error::opencode : aucun modèle n'a abouti ($CHAIN) ; limite de quota détectée sur au moins une tentative — relancer plus tard ou configurer un autre modèle"
else
  echo "::error::opencode : échec de la chaîne complète ($CHAIN)"
fi
exit 1
