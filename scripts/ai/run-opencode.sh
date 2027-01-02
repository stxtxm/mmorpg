#!/usr/bin/env bash
# Lance `opencode run` sur des modèles gratuits, avec :
#   - une chaîne de modèles gratuits sans clé API, propre à chaque rôle (OPENCODE_ROLE) ;
#   - un timeout par tentative (OPENCODE_TIMEOUT_MIN) ;
#   - une détection rapide d'inactivité (OPENCODE_IDLE_S) : si le flux stdout/stderr
#     reste muet > N s (modèle gratuit figé), on bascule aussitôt sur le modèle suivant
#     au lieu d'attendre 15-30 min ;
#   - une détection instantanée de quota/rate-limit dans le log avant même la fin du timeout ;
#   - un budget global (OPENCODE_BUDGET_S, 0 = illimité dans ce script — les workflows
#     le fixent) : la chaîne ne peut pas dépasser le timeout du job GitHub, qui tuerait
#     le runner en plein modèle sans laisser publier le travail déjà fait ;
#   - une sortie attendue optionnelle (OPENCODE_EXPECT_FILE, et OPENCODE_EXPECT_RE qu'une de
#     ses lignes doit vérifier) : un modèle qui termine sans l'avoir écrite n'a pas abouti,
#     la chaîne passe au suivant (review : le verdict ; triage : les propositions).
# Point d'entrée partagé de ai-triage / ai-dev / ai-review / ai-research.
set -uo pipefail

# Chaînes par défaut, sans clé : deux fournisseurs indépendants, Zen (`opencode/*`, natif) et Kilo anonyme.
# Zen est absent de la review : son palier gratuit refuse cette tâche dès la 2e requête
# (0 run abouti sur 12 dans l'historique, 0 sur 4 à la sonde du 2026-12-12).
KILO_LIGHTNING="kilo-free/nvidia/nemotron-3.5-lightning:free"
KILO_FAST="$KILO_LIGHTNING kilo-free/stealth/glyph-cluster"
KILO_CANDIDATES="kilo-free/upstage/solar-mini-4-5-free kilo-free/nvidia/nemotron-3.5-super-vl:free"
case "${OPENCODE_ROLE:-}" in
  dev)      DEFAULT_CHAIN="opencode/deepseek-v4.1-flash-free opencode/big-pickle $KILO_FAST $KILO_CANDIDATES kilo-free/recursive/flint-v1.1:free opencode/nemotron-3.5-lightning-free" ;;
  # Nemotron Lightning passe après les autres pour écrire longtemps : figé 8 fois sur 9 en triage et en recherche
  # (runs de fin décembre 2026), alors qu'il rend ses reviews en une à trois minutes.
  triage)   DEFAULT_CHAIN="opencode/deepseek-v4.1-flash-free kilo-free/stealth/glyph-cluster $KILO_CANDIDATES $KILO_LIGHTNING kilo-free/openrouter/free opencode/big-pickle" ;;
  research) DEFAULT_CHAIN="opencode/deepseek-v4.1-flash-free kilo-free/stealth/glyph-cluster opencode/big-pickle $KILO_CANDIDATES $KILO_LIGHTNING" ;;
  *)        DEFAULT_CHAIN="$KILO_FAST $KILO_CANDIDATES kilo-free/recursive/flint-v1.1:free" ;;
esac

if [ -n "${OPENCODE_MODELS:-}" ]; then
  CHAIN="$OPENCODE_MODELS"
elif [ -n "${OPENCODE_MODEL:-}" ]; then
  CHAIN="$OPENCODE_MODEL $(echo "$DEFAULT_CHAIN" | tr ' ' '\n' | grep -Fxv -- "$OPENCODE_MODEL" | tr '\n' ' ')"
else
  CHAIN="$DEFAULT_CHAIN"
fi

read -r -a MODELS <<< "$(echo "$CHAIN" | tr -s ' \n' ' ')"
if [ "${1:-}" = "--list-models" ]; then
  printf '%s\n' "${MODELS[@]}"
  exit 0
fi
PROMPT_FILE="${1:?prompt file requis}"
# Journaux dans /tmp (lus par les workflows). OPENCODE_LOG_DIR les isole : deux exécutions
# simultanées sur une même machine liraient sinon le journal l'une de l'autre (faux mur de quota).
LOG_DIR="${OPENCODE_LOG_DIR:-/tmp}"
RUN_LOG="$LOG_DIR/opencode-run.log"
MAX_ATTEMPTS=${OPENCODE_ATTEMPTS:-0}
[ "$MAX_ATTEMPTS" -ge 1 ] 2>/dev/null || MAX_ATTEMPTS=${#MODELS[@]}
ATTEMPTS=$(( MAX_ATTEMPTS < ${#MODELS[@]} ? MAX_ATTEMPTS : ${#MODELS[@]} ))

TIMEOUT_MIN="${OPENCODE_TIMEOUT_MIN:-15}"
# Minutes éventuellement fractionnaires (0.5 = 30 s, utile en test).
TIMEOUT_S=$(awk -v m="$TIMEOUT_MIN" 'BEGIN { printf "%d", m * 60 }' 2>/dev/null || echo 0)
[ "$TIMEOUT_S" -ge 10 ] 2>/dev/null || TIMEOUT_S=60

# Budget global de la chaîne (secondes). 0 = pas de plafond côté script.
BUDGET_S="${OPENCODE_BUDGET_S:-0}"
case "$BUDGET_S" in (*[!0-9]*|'') BUDGET_S=0 ;; esac
CHAIN_START=$(date +%s)

# Temps max sans croissance du fichier log avant de considérer le modèle figé.
IDLE_S="${OPENCODE_IDLE_S:-150}"
[ "$IDLE_S" -ge 15 ] 2>/dev/null || IDLE_S=150

# Plancher de la part de budget attribuée à un modèle (secondes) : sous ce seuil, un modèle
# n'a pas le temps d'écrire sa fiche et son échec ne dit rien de lui.
MIN_SHARE_S="${OPENCODE_MIN_SHARE_S:-420}"
case "$MIN_SHARE_S" in (*[!0-9]*|'') MIN_SHARE_S=420 ;; esac
[ "$MIN_SHARE_S" -ge 10 ] || MIN_SHARE_S=10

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
# Inclut le mur Kilo anonyme constaté en CI le 2026-12-12 (« Sign up for free to
# continue… ») : sans cette détection, les modèles restants du même provider étaient
# tous retentés un par un et l'échec final ne portait même pas la mention quota.
LIMIT_RE='^(Error:|!?[[:space:]]*retrying([[:space:]]*\([^)]*\))?:).*(Free usage limit reached|Free tier rate limit|Free model capacity exhausted|usage limit (reached|exceeded)|rate limit(ed| (reached|exceeded))|too many requests|quota (exhausted|exceeded)|insufficient_quota|HTTP 429|Sign up for free to continue|create a free account|payment required|HTTP 402|insufficient (credits|balance|quota))'

has_provider_limit() {
  LC_ALL=C sed -E 's/\x1b\[[0-9;]*m//g' "$RUN_LOG" | grep -iE "$LIMIT_RE" >/dev/null
}
LIMIT_RETRIES=${OPENCODE_LIMIT_RETRIES:-1}
LIMIT_WAIT=${OPENCODE_LIMIT_WAIT:-20}
[ "$LIMIT_RETRIES" -ge 0 ] 2>/dev/null || LIMIT_RETRIES=1
[ "$LIMIT_WAIT" -ge 1 ] 2>/dev/null || LIMIT_WAIT=20

kill_tree() {
  local pid=$1
  # Tuer tout le groupe de process : un modèle tué en plein `npm test` / outil bash
  # laissait sinon des orphelins qui continuaient à écrire dans le worktree pendant
  # que le modèle suivant explorait le même arbre.
  kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
  sleep 1
  kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true
}

expected_output_ok() {
  [ -n "${OPENCODE_EXPECT_FILE:-}" ] || return 0
  if [ "${OPENCODE_ROLE:-}" = research ]; then
    node "$(dirname -- "${BASH_SOURCE[0]}")/triage-publish.mjs" check-research-output "$OPENCODE_EXPECT_FILE"
    return $?
  fi
  [ -s "$OPENCODE_EXPECT_FILE" ] && grep -qiE -- "${OPENCODE_EXPECT_RE:-.}" "$OPENCODE_EXPECT_FILE"
}

# Review seulement : un modèle qui affiche sa review sans écrire le fichier perdait son verdict (run
# 49061526993). On reprend alors sa dernière réponse (après le dernier en-tête d'étape « > agent · modèle »),
# si sa dernière ligne est la ligne attendue et qu'elle ne contient aucune commande shell : la sortie d'une
# commande peut recopier le diff relu, donc une fausse ligne VERDICT. Jamais pour le triage (JSON).
recover_last_answer() {
  [ "${OPENCODE_ROLE:-review}" = review ] && [ -n "${OPENCODE_EXPECT_FILE:-}" ] || return 1
  local answer
  answer=$(sed -E 's/(\x1b|\^\[)\[[0-9;]*m//g' "$RUN_LOG" | awk '/^> [[:alnum:]_-]+ · /{buf=""; next} {buf=buf $0 "\n"} END{printf "%s", buf}')
  grep -qE '^\$ ' <<< "$answer" && return 1
  grep -vE '^[[:space:]]*$' <<< "$answer" | tail -n 1 | grep -qiE -- "${OPENCODE_EXPECT_RE:-.}" || return 1
  printf '%s\n' "$answer" > "$OPENCODE_EXPECT_FILE"
}

run_with_watchdog() {
  local model=$1
  local timeout_s=${2:-$TIMEOUT_S}
  rm -f "$RUN_LOG"
  : > "$RUN_LOG"

  local start_ts last_growth_ts now last_size cur_size elapsed idle
  start_ts=$(date +%s)
  last_growth_ts=$start_ts
  last_size=0

  if command -v setsid >/dev/null 2>&1; then
    setsid opencode run --standalone --auto --title "ai-${OPENCODE_ROLE:-review}" -m "$model" "$PROMPT" > "$RUN_LOG" 2>&1 < /dev/null &
  else
    opencode run --standalone --auto --title "ai-${OPENCODE_ROLE:-review}" -m "$model" "$PROMPT" > "$RUN_LOG" 2>&1 < /dev/null &
  fi
  local pid=$!
  local reason=""

  while kill -0 "$pid" 2>/dev/null; do
    sleep 2
    now=$(date +%s)
    elapsed=$((now - start_ts))
    cur_size=$(wc -c < "$RUN_LOG" 2>/dev/null || echo 0)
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
    if [ "$elapsed" -ge "$timeout_s" ]; then
      reason="timeout"
      kill_tree "$pid"
      wait "$pid" 2>/dev/null || true
      return 124
    fi
    if [ "$idle" -ge "$IDLE_S" ]; then
      reason="idle"
      echo "" >> "$RUN_LOG"
      echo "[watchdog] aucune sortie depuis ${idle}s — abandon du modèle $model" >> "$RUN_LOG"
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
  # Budget global : ne jamais laisser le timeout du job GitHub tuer le runner en
  # pleine tentative (le travail déjà fait ne serait plus publié).
  # Une part MIN_SHARE_S est réservée à chaque modèle restant : sans cela, deux tentatives
  # qui vont jusqu'au timeout (900 s chacune, run 53174788864) mangeaient les 2700 s du budget
  # et les modèles suivants, expédiés en quelques secondes, étaient perdus sur un mur de
  # quota au lieu d'être réellement tentés.
  EFFECTIVE_TIMEOUT_S="$TIMEOUT_S"
  if [ "$BUDGET_S" -gt 0 ]; then
    REMAINING_S=$(( BUDGET_S - ($(date +%s) - CHAIN_START) ))
    if [ "$REMAINING_S" -lt 10 ]; then
      echo "::error::budget global épuisé (${BUDGET_S}s) avant $MODEL — arrêt de la chaîne"
      break
    fi
    # Une part est mise de côté pour chaque modèle restant, majorée du temps de surveillance
    # (~2 s par tentative) : sans cette marge, le dernier modèle tombait sous la part promise.
    # Le modèle courant reçoit le reste, plafonné au timeout nominal ; un modèle rapide rend
    # du temps aux suivants.
    RESERVE_S=$(( (ATTEMPTS - n) * (MIN_SHARE_S + 5) ))
    SHARE_S=$(( REMAINING_S - RESERVE_S ))
    [ "$SHARE_S" -lt "$MIN_SHARE_S" ] && SHARE_S="$MIN_SHARE_S"
    [ "$SHARE_S" -gt "$TIMEOUT_S" ] && SHARE_S="$TIMEOUT_S"
    [ "$SHARE_S" -gt "$REMAINING_S" ] && SHARE_S="$REMAINING_S"
    EFFECTIVE_TIMEOUT_S="$SHARE_S"
  fi
  tries=0
  while :; do
    t0=$(date +%s)
    echo "::group::opencode run -m $MODEL (modèle $n/$ATTEMPTS, timeout ${EFFECTIVE_TIMEOUT_S}s, idle ${IDLE_S}s)"
    if [ "${OPENCODE_ROLE:-}" = research ] && [ -n "${OPENCODE_EXPECT_FILE:-}" ]; then
      rm -f -- "$OPENCODE_EXPECT_FILE" || exit 1
    fi
    run_with_watchdog "$MODEL" "$EFFECTIVE_TIMEOUT_S"
    status=$?
    if [ "${OPENCODE_ROLE:-}" = research ] && [ -n "${OPENCODE_EXPECT_FILE:-}" ]; then
      if expected_output_ok; then
        if [ "$status" -ne 0 ]; then
          echo "::warning::$MODEL s'est arrêté (code $status) après avoir écrit une sortie de recherche valide — sortie conservée"
        fi
        status=0
      elif [ "$status" -eq 0 ]; then
        status=65
      fi
    elif [ "$status" -eq 0 ] && ! expected_output_ok; then
      if recover_last_answer && expected_output_ok; then
        echo "::notice::$MODEL a affiché sa review sans l'écrire : dernière réponse reprise dans $OPENCODE_EXPECT_FILE"
      else
        status=65
      fi
    fi
    elapsed=$(( $(date +%s) - t0 ))
    tail -n 80 "$RUN_LOG"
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
    cp "$RUN_LOG" "$LOG_DIR/opencode-run.ok.log"
    printf '{"model":"%s","elapsedSec":%d,"attempt":%d,"totalModels":%d}\n' "$MODEL" "$elapsed" "$n" "$ATTEMPTS" > "$LOG_DIR/opencode-meta.json"
    echo "opencode ($MODEL) terminé en ${elapsed}s (modèle $n/$ATTEMPTS)"
    exit 0
  fi

  if [ "$status" -eq 124 ]; then
    echo "::warning::opencode ($MODEL) timeout > ${EFFECTIVE_TIMEOUT_S}s"
  elif [ "$status" -eq 125 ]; then
    echo "::warning::opencode ($MODEL) figé sans sortie > ${IDLE_S}s — bascule rapide"
  elif [ "$status" -eq 65 ]; then
    echo "::warning::opencode ($MODEL) a terminé sans écrire la sortie attendue ($OPENCODE_EXPECT_FILE) — modèle suivant"
  else
    echo "::warning::opencode ($MODEL) a échoué (code $status, ${elapsed}s)"
  fi
done

if [ "$LIMITED" -eq 1 ]; then
  echo "::error::opencode : aucun modèle n'a abouti ($CHAIN) ; limite de quota détectée sur au moins une tentative — relancer plus tard ou configurer un autre modèle/provider"
else
  echo "::error::opencode : échec de la chaîne complète ($CHAIN)"
fi
[ "$BUDGET_S" -gt 0 ] && echo "::notice::budget global de la chaîne : ${BUDGET_S}s (OPENCODE_BUDGET_S)"
exit 1
