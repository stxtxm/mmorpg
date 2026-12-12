#!/usr/bin/env bash
# Contrôle de parité Node / Cloudflare, écrit dans le contexte de la review.
# Règle : tout fichier `server/src/*.ts` qui existe sous le même nom dans
# `server/cloudflare/src/` doit y être identique, sauf `index.ts` (propre à chaque
# plateforme). Les 7 premières lignes sont ignorées : l'en-tête de `bots.ts` et de
# `movement.ts` cite l'autre copie. Seuls les fichiers modifiés par la PR sont comparés.
# Usage (depuis la racine de l'arbre relu) : parity-check.sh <fichier listant les chemins modifiés>
set -uo pipefail

CHANGED_LIST=$(cat "${1:?liste des chemins modifiés requise}")
CHECKED=0
PARITY_OK=true
for NODE_FILE in server/src/*.ts; do
  F=$(basename "$NODE_FILE")
  CF_FILE="server/cloudflare/src/$F"
  [ "$F" = "index.ts" ] && continue
  [ -f "$CF_FILE" ] || continue
  grep -qxF -e "$NODE_FILE" -e "$CF_FILE" <<< "$CHANGED_LIST" || continue
  CHECKED=$((CHECKED + 1))
  DIFF_LINES=$(diff -u <(tail -n +8 "$NODE_FILE") <(tail -n +8 "$CF_FILE") || true)
  if [ -n "$DIFF_LINES" ]; then
    PARITY_OK=false
    echo "⚠️ ÉCART détecté sur $F (modifié par cette PR) :"
    # `|| true` : sous pipefail, head qui ferme le tube tôt tuerait echo par SIGPIPE.
    echo "$DIFF_LINES" | head -n 40 || true
  fi
done
if [ "$CHECKED" -eq 0 ]; then
  echo "OK : aucun module partagé Node/Cloudflare modifié par cette PR."
elif [ "$PARITY_OK" = "true" ]; then
  echo "OK : $CHECKED module(s) partagé(s) modifié(s), aucune divergence."
fi
