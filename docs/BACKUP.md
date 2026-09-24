# Sauvegardes et restauration

## Ce qui est sauvegardé

- **La base PostgreSQL entière** (toutes les pharmacies et la plateforme) :
  `pg_dump` en texte, compressé gzip, écrit dans `BACKUP_DIR`
  (`/data/backups` dans le conteneur, `./backups` en développement), sous le
  nom `technova-pharmacy-<horodatage>.sql.gz`.
- **Les fichiers téléversés** (`UPLOAD_DIR` : logos, images produits,
  justificatifs de dépense, documents fournisseurs) ne sont pas dans le dump :
  copier le volume `uploads` séparément.

Le compte de `DATABASE_URL` doit pouvoir lire toutes les lignes malgré la RLS :
superutilisateur (cas du conteneur `db`) ou rôle `BYPASSRLS` (voir
DEPLOYMENT.md). Sans cela `pg_dump` s'arrête et la sauvegarde est marquée
`FAILED` avec le message.

## Quand

- Chaque nuit à 02:00 (heure du serveur), par le planificateur intégré.
- À la demande dans la console : **Sauvegardes → Sauvegarder maintenant**
  (permission `backups.manage`), ou `POST /api/v1/platform/backups`.

## Ce que « vérifiée » veut dire

Un enregistrement `RUNNING` est créé avant d'écrire quoi que ce soit. Il ne
passe `VERIFIED` qu'après que le fichier a été **relu depuis le disque**, sa
taille et son empreinte SHA-256 enregistrées ; un échec porte toujours son
message. Un enregistrement terminé ne se modifie plus. La vue d'ensemble de la
console affiche la dernière sauvegarde vérifiée.

## Rétention

`BACKUP_RETENTION_DAYS` (30 par défaut) : les fichiers plus anciens sont
supprimés après chaque sauvegarde réussie ; l'historique reste. Copier les
dumps hors du serveur (autre machine, stockage distant) : une sauvegarde sur la
machine qui tombe n'en est pas une.

## Restauration

La restauration écrase une base vivante ; elle se fait à la main.

```bash
# 1. Arrêter l'API.
docker compose stop api
# 2. Recréer une base vide.
docker compose exec db psql -U technova_owner -d postgres -c "DROP DATABASE technova_pharmacy;"
docker compose exec db psql -U technova_owner -d postgres -c "CREATE DATABASE technova_pharmacy OWNER technova_owner;"
docker compose exec db psql -U technova_owner -d technova_pharmacy -c "CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS btree_gist;"
# 3. Restaurer le dump choisi.
gunzip -c backups/technova-pharmacy-2026-09-24T02-00-00.sql.gz | docker compose exec -T db psql -U technova_owner -d technova_pharmacy
# 4. Redémarrer : l'API applique les migrations plus récentes que le dump.
docker compose up -d api
# 5. Vérifier /api/v1/ready, puis la chaîne d'audit dans la console (Journal d'audit).
```

Le rôle `technova_app` est global au serveur PostgreSQL : sur un serveur neuf,
la migration le recrée ; s'il existe déjà, les droits du dump s'y rattachent.

## Test de reprise

Une sauvegarde n'est valide que si elle a été restaurée. Chaque trimestre :
restaurer le dernier dump dans une base `technova_essai`, démarrer une API
dessus, se connecter à une pharmacie et à la console, vérifier la chaîne
d'audit, puis supprimer la base d'essai. Noter la date et la durée.

## Reprise après sinistre

1. Nouveau serveur avec Docker (voir DEPLOYMENT.md).
2. Restaurer `.env` **à l'identique** : `APP_ENCRYPTION_KEY` déchiffre les
   secrets 2FA, les secrets JWT signent les sessions.
3. Restaurer le dernier dump et le volume `uploads`.
4. Démarrer, vérifier `/api/v1/ready`.
5. Prévenir les pharmacies : les sessions ouvertes sont perdues, mots de passe
   et 2FA sont intacts.
