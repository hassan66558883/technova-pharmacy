# L'API, construite une fois et exécutée par un utilisateur non privilégié.

FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package*.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN npm ci --workspaces --include-workspace-root --ignore-scripts

COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build --workspace @medpharma/shared \
 && npx --workspace apps/api prisma generate \
 && npx --workspace apps/api tsc -p tsconfig.json

# --- Exécution ---------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# pg_dump n'est pas optionnel : sans lui le module de sauvegarde ne peut rien.
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client tini \
 && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/node_modules node_modules
COPY --from=build /app/package*.json ./
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/packages/shared/package.json packages/shared/
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/api/src/generated apps/api/src/generated
COPY --from=build /app/apps/api/prisma apps/api/prisma
COPY --from=build /app/apps/api/prisma.config.ts apps/api/
COPY --from=build /app/apps/api/scripts apps/api/scripts
# L'emblème imprimé en tête des exports PDF.
COPY --from=build /app/apps/api/assets apps/api/assets
COPY --from=build /app/apps/api/package.json apps/api/

RUN mkdir -p /data/uploads /data/backups && chown -R node:node /data /app
ENV UPLOAD_DIR=/data/uploads BACKUP_DIR=/data/backups PG_DUMP_PATH=/usr/bin/pg_dump

USER node
EXPOSE 4100

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4100/api/v1/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/api/dist/main.js"]
