-- Exécuté une fois, en superutilisateur, à la création du répertoire de données.
-- pg_trgm porte chaque champ de recherche ; btree_gist les contraintes d'exclusion.
-- Le rôle applicatif ne peut pas les installer lui-même.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;
