#!/usr/bin/env bash
# Toute écriture des jobs `publish` (gh, git push) passe par ici : exécutée telle quelle, ou
# seulement affichée quand DRY_RUN=true (entrée `dry_run` des workflows AI).
if [ "${DRY_RUN:-false}" = "true" ]; then
  printf '[dry-run]'
  printf ' %q' "$@"
  echo
else
  exec "$@"
fi
