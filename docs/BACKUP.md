# Sauvegardes et restauration

## Ce qui est sauvegardé

- **La base PostgreSQL** : `pg_dump` en format texte, compressé gzip, écrit dans
  `BACKUP_DIR` (`/data/backups` dans le conteneur, `./backups` en développement).
- **Les fichiers téléversés** (`UPLOAD_DIR` : logos, documents fournisseurs,
  images produits, preuves de livraison) : à sauvegarder séparément (copie du
  volume `uploads`), ils ne sont pas dans le dump.

## Quand

- Automatiquement chaque nuit à 02:00 (heure du serveur) par le planificateur
  intégré (`BackupsScheduler`).
- À la demande depuis **Système et sauvegardes → Sauvegarder maintenant**
  (permission `backups.create`), ou par `POST /api/v1/backups`.

## Ce que « vérifiée » veut dire

Un enregistrement `backups` est créé `RUNNING` avant d'écrire quoi que ce soit.
Il ne passe `VERIFIED` qu'après que le fichier a été **relu depuis le disque**,
sa taille et son empreinte SHA-256 calculées et enregistrées. Une contrainte
SQL refuse le statut `VERIFIED` sans empreinte ni taille, et un échec porte
toujours son message (`FAILED` + `error`). Un enregistrement terminé ne se
modifie plus. Le tableau de bord signale une sauvegarde vieille de plus de 24 h.

## Rétention

`BACKUP_RETENTION_DAYS` (30 par défaut) : les fichiers plus anciens sont
supprimés après chaque sauvegarde réussie ; l'historique des enregistrements
reste. Copiez les dumps hors du serveur (disque externe, autre machine,
stockage distant) : une sauvegarde sur la machine qui tombe n'en est pas une.

## Restauration

La restauration écrase une base vivante ; elle se fait à la main, par
quelqu'un qui regarde ce qu'il fait.

```bash
# 1. Arrêter l'API (docker compose stop api, ou le service systemd).
# 2. Recréer une base vide (ou vider l'existante).
docker compose exec db psql -U medpharma_app -d postgres -c "DROP DATABASE medpharma;"
docker compose exec db psql -U medpharma_app -d postgres -c "CREATE DATABASE medpharma OWNER medpharma_app;"
docker compose exec db psql -U medpharma_app -d medpharma -c "CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS btree_gist;"
# 3. Restaurer le dump choisi.
gunzip -c backups/medpharma-2026-09-16T02-00-00.sql.gz | docker compose exec -T db psql -U medpharma_app -d medpharma
# 4. Appliquer les migrations plus récentes que le dump, s'il y en a.
docker compose run --rm api sh -c "cd apps/api && npx prisma migrate deploy"
# 5. Redémarrer l'API et vérifier /api/v1/ready, puis la chaîne d'audit dans Système.
```

Sans Docker : mêmes commandes avec `psql` local et `PG_DUMP_PATH`/`psql` du
serveur PostgreSQL.

## Test de reprise

Une sauvegarde n'est valide que si elle a été restaurée au moins une fois.
Chaque trimestre : restaurer le dernier dump dans une base `medpharma_essai`,
démarrer une API dessus (`DATABASE_URL` pointant vers elle), se connecter,
ouvrir le journal d'audit et vérifier que la chaîne est intacte, puis
supprimer la base d'essai. Noter la date et la durée dans le registre
d'exploitation.

## Reprise après sinistre

1. Nouveau serveur Ubuntu avec Docker (voir [DEPLOYMENT.md](DEPLOYMENT.md)).
2. Restaurer `.env` (secrets identiques : les secrets TOTP chiffrés et les
   sessions en dépendent).
3. Restaurer le dernier dump (ci-dessus) et le volume `uploads`.
4. Démarrer, exécuter `npm run preflight`, vérifier `/api/v1/ready`.
5. Informer les utilisateurs : les sessions ouvertes avant le sinistre sont
   perdues, les mots de passe et la MFA sont intacts.
