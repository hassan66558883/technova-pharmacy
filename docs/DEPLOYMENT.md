# Déploiement

Cible : un serveur Ubuntu 22.04/24.04 sur le réseau du distributeur (ou un
serveur privé virtuel), Docker et Docker Compose, Nginx devant l'application,
HTTPS.

## 1. Préparer le serveur

```bash
sudo apt update && sudo apt install -y docker.io docker-compose-plugin git ufw
sudo usermod -aG docker $USER && newgrp docker
sudo ufw allow 22 && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable
```

## 2. Récupérer le code et configurer

```bash
git clone <dépôt> /opt/medpharma && cd /opt/medpharma
cp .env.example .env
```

Dans `.env` :

| Clé | Valeur |
|---|---|
| `NODE_ENV` | `production` |
| `POSTGRES_PASSWORD` | mot de passe fort du rôle applicatif |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | `openssl rand -base64 48` (deux valeurs différentes) |
| `APP_ENCRYPTION_KEY` | `openssl rand -base64 32` |
| `FRONTEND_URL` | `https://medpharma.exemple.td` (l'adresse que le personnel ouvrira) |
| `SEED_DEMO_USERS` | `false` |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | premier compte (à changer à la première connexion) |
| `SMTP_*`, `MAIL_FROM` | facultatif, pour les courriels |
| `HTTP_PORT` | port publié par le conteneur web (8080 par défaut) |

## 3. Construire et initialiser

```bash
docker compose build
docker compose up -d db
docker compose run --rm api sh -c "cd apps/api && npx prisma migrate deploy && npx tsx prisma/seed.ts"
docker compose run --rm api node apps/api/scripts/preflight.mjs
docker compose up -d
```

Le conteneur `api` applique les migrations, exécute le contrôle préalable et
refuse de démarrer si quelque chose manque (secret par défaut, extension
absente, migration non appliquée, dossier de sauvegarde non inscriptible).

## 4. HTTPS avec Nginx sur l'hôte

Le conteneur `web` écoute en HTTP sur `HTTP_PORT`. Sur l'hôte, un Nginx
termine TLS (Let's Encrypt avec `certbot`, ou un certificat interne pour un LAN)
et transmet vers `http://127.0.0.1:8080` :

```nginx
server {
  listen 443 ssl http2;
  server_name medpharma.exemple.td;
  ssl_certificate     /etc/letsencrypt/live/medpharma.exemple.td/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/medpharma.exemple.td/privkey.pem;
  client_max_body_size 25m;
  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
  }
}
server { listen 80; server_name medpharma.exemple.td; return 301 https://$host$request_uri; }
```

Le cookie de session est marqué `Secure` en production : sans HTTPS, personne
ne peut se connecter — c'est voulu.

## 5. Exploitation

- **Journaux** : `docker compose logs -f api`.
- **Santé** : `GET /api/v1/health` (processus + base) et `GET /api/v1/ready`
  (migrations et extensions) ; le conteneur `api` a un `HEALTHCHECK` sur
  `/ready`.
- **Mise à jour** : `git pull && docker compose build && docker compose up -d`
  (les migrations s'appliquent au démarrage de l'API).
- **Sauvegardes** : automatiques chaque nuit dans le volume `backups` ; copier
  ce volume hors du serveur (voir [BACKUP.md](BACKUP.md)).
- **Fichiers** : volume `uploads` à sauvegarder avec la base.

## Sans Docker (service systemd)

1. Installer Node.js 22, PostgreSQL 16 (`CREATE EXTENSION pg_trgm; btree_gist;`
   en superutilisateur sur la base), Nginx.
2. `npm ci && npm run build`, puis `cd apps/api && npx prisma migrate deploy &&
   npx tsx prisma/seed.ts`.
3. Unité systemd exécutant `node apps/api/dist/main.js` avec
   `EnvironmentFile=/opt/medpharma/.env`, `Restart=always`, utilisateur dédié.
4. Nginx sert `apps/web/dist` et transmet `/api/` vers `127.0.0.1:4100` (voir
   `apps/web/nginx.conf` pour les règles de cache et de repli SPA).
5. `PG_DUMP_PATH` doit pointer sur le `pg_dump` du serveur.

## Développement

```bash
npm install
cp .env.example .env
npm run db:dev        # PostgreSQL embarqué sur 127.0.0.1:5449 (dossier .pgdata)
npm run db:setup      # migrations + amorçage
npm run dev           # API :4200, client :5184 (le client proxifie /api)
```
