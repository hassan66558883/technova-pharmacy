-- La console affiche les connexions ouvertes sur la base et celles qui exécutent
-- une requête. Le rôle applicatif (technova_app) ne voit pas l'état des sessions
-- ouvertes sous un autre rôle : cette fonction, exécutée avec les droits de son
-- propriétaire, ne lui rend que les deux compteurs — jamais le texte des requêtes.
CREATE OR REPLACE FUNCTION database_connection_stats(OUT open_connections integer, OUT active_connections integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS $fn$
    SELECT count(*)::integer, (count(*) FILTER (WHERE state = 'active'))::integer
    FROM pg_stat_activity
    WHERE datname = current_database()
  $fn$;
REVOKE ALL ON FUNCTION database_connection_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION database_connection_stats() TO technova_app;
