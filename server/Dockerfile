# Image du serveur de jeu Node (WebSocket autoritaire) pour l'auto-hébergement gratuit
# (VM Oracle Always Free, NAS, PC) : voir docs/HEBERGEMENT.md.
# Contexte de build = RACINE du dépôt :  docker build -f server/Dockerfile -t mmorpg-server .
#
# L'étape de build tourne sur la plateforme de la machine qui construit : le JS produit ne
# dépend pas de l'architecture, et l'étape finale n'a aucun RUN. L'image arm64 (VM Ampere)
# se construit donc sans émulation.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci --workspace server --include-workspace-root=false --ignore-scripts
COPY server/tsconfig.json server/
COPY server/src server/src
RUN npm run build --workspace server && mkdir /data

FROM node:22-alpine
ENV NODE_ENV=production PORT=2567 DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/server/package.json ./
COPY --from=build /app/server/dist ./dist
COPY --from=build /app/node_modules/ws ./node_modules/ws
# /data (profils des joueurs, monde des bots) appartient à l'utilisateur non-root du process.
COPY --from=build --chown=node:node /data /data
USER node
VOLUME /data
EXPOSE 2567
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
CMD ["node", "dist/index.js"]
