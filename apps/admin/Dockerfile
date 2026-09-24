# La console d'administration TECHNOVA : fichiers statiques servis par nginx,
# sur un port à part, sans rien partager avec le client des pharmacies.

FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package*.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/admin/package.json apps/admin/
RUN npm ci --workspaces --include-workspace-root --ignore-scripts

COPY packages/shared packages/shared
COPY apps/admin apps/admin
ARG VITE_API_URL=/api/v1
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build --workspace @technova/shared && npm run build --workspace @technova/admin

FROM nginx:1.27-alpine AS runtime
COPY --from=build /app/apps/admin/dist /usr/share/nginx/html
COPY apps/admin/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
