# Déploiement

Cible : un serveur Linux (Ubuntu 22.04/24.04) avec Docker, derrière un proxy
HTTPS. Deux adresses publiques : celle des pharmacies (ex.
`https://app.technova.td`) et celle de la console TECHNOTCHAD (ex.
`https://admin.technova.td`, à ne pas exposer librement).

## 1. Préparer

```bash
git clone <dépôt> technova-pharmacy && cd technova-pharmacy
cp .env.example .env
```

Compléter `.env` :

| Variable | Valeur |
|---|---|
| `POSTGRES_PASSWORD` | mot de passe robuste du compte propriétaire de la base |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | `openssl rand -base64 48`, deux valeurs différentes |
| `APP_ENCRYPTION_KEY` | `openssl rand -base64 32` — **à conserver** : il chiffre les secrets 2FA |
| `FRONTEND_URL` | adresse des pharmacies (`https://app.technova.td`) |
| `ADMIN_URL` | adresse de la console (`https://admin.technova.td`) |
| `SEED_PLATFORM_EMAIL`, `SEED_PLATFORM_PASSWORD` | le premier compte TECHNOTCHAD (mot de passe robuste, changé à la première connexion) |
| `SMTP_*`, `MAIL_FROM` | facultatif : courriels (réinitialisation, alertes externes) |
| `SMS_*` | facultatif : fournisseur SMS générique |
| `HTTP_PORT`, `ADMIN_PORT`, `ADMIN_BIND` | ports publiés (8080, 8081, 127.0.0.1 par défaut) |

## 2. Construire et initialiser

```bash
docker compose build
docker compose up -d db
docker compose run --rm api sh -c "npx prisma migrate deploy --schema apps/api/prisma/schema.prisma && cd apps/api && npx tsx prisma/seed.ts"
docker compose up -d
```

La migration crée le rôle `technova_app` (`NOLOGIN NOSUPERUSER NOBYPASSRLS`)
et le donne au compte de connexion. Au démarrage, l'API :

1. applique les migrations en attente ;
2. exécute le contrôle préalable (`scripts/preflight.mjs`) ;
3. vérifie la base, les extensions `pg_trgm` et `btree_gist`, et que son rôle
   effectif est **soumis à la RLS** — sinon elle refuse de démarrer.

Vérifier : `curl -fsS http://127.0.0.1:8080/api/v1/ready`.

## 3. Publier en HTTPS

Placer un proxy (Caddy, nginx, Traefik) devant les conteneurs `web` (8080) et
`admin` (8081). Exemple Caddy :

```
app.technova.td {
  reverse_proxy 127.0.0.1:8080
}

admin.technova.td {
  @outside not remote_ip 203.0.113.0/24   # adresses de TECHNOTCHAD ou du VPN
  respond @outside 403
  reverse_proxy 127.0.0.1:8081
}
```

Les cookies de session sont `secure` en production : servir en HTTPS
uniquement.

## 4. Première connexion

1. Ouvrir la console, se connecter avec `SEED_PLATFORM_EMAIL`, changer le mot
   de passe, activer la 2FA (**Mon compte**).
2. Vérifier les plans et leurs prix (**Plans et fonctionnalités**), les
   coordonnées du support (**Paramètres**).
3. Créer la première pharmacie (**Pharmacies → Nouvelle pharmacie**) : son
   administrateur reçoit ses identifiants hors ligne et termine l'assistant de
   mise en service à sa première connexion.

## Base de données hors Docker (serveur géré)

Avec un PostgreSQL existant, séparer les comptes :

```sql
-- Propriétaire du schéma : migrations et sauvegardes. BYPASSRLS est nécessaire
-- à pg_dump, qui refuse de vider une table dont la RLS filtrerait des lignes.
CREATE ROLE technova_owner LOGIN PASSWORD '…' BYPASSRLS;
CREATE DATABASE technova_pharmacy OWNER technova_owner;
\c technova_pharmacy
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;
```

`DATABASE_URL` pointe vers `technova_owner` et `DB_APP_ROLE=technova_app` :
chaque connexion de l'API bascule sur le rôle soumis à la RLS. Variante plus
stricte : un compte de connexion dédié `technova_api LOGIN NOBYPASSRLS`, membre
de `technova_app`, pour l'API (avec `DB_APP_ROLE` vide ou `technova_app`), le
propriétaire ne servant qu'aux migrations et aux sauvegardes.

## Mettre à jour

```bash
git pull
docker compose build
docker compose up -d        # l'API applique les migrations au démarrage
docker compose run --rm api sh -c "cd apps/api && npx tsx prisma/seed.ts"   # complète le catalogue, resynchronise les rôles livrés
```

Faire une sauvegarde avant toute mise à jour (voir BACKUP.md).

## Exploitation

- Journaux : `docker compose logs -f api` (JSON, niveau `LOG_LEVEL`).
- Santé : `/api/v1/health` (processus), `/api/v1/ready` (base et migrations).
- Surveillance : la console (**Vue d'ensemble**) montre les licences qui
  expirent, les tickets ouverts, les connexions refusées, la dernière
  sauvegarde vérifiée, la taille de la base.
- Volumes à sauvegarder : `db-data` (via les dumps), `uploads`, `backups`, et
  le fichier `.env`.
