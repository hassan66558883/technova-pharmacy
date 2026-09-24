# Sécurité

TECHNOVA PHARMACY héberge plusieurs pharmacies dans une même base. La première
exigence est qu'aucune ne puisse lire ni modifier les données d'une autre, même
en cas d'erreur dans le code applicatif. La seconde est que chaque action
sensible laisse une trace qu'on ne peut pas effacer.

## Isolation entre pharmacies

Trois couches, de la plus profonde à la plus visible :

1. **RLS PostgreSQL forcée.** Chaque table métier porte `tenant_id` (valeur par
   défaut `current_tenant_id()`) et une politique qui ne laisse voir et écrire
   que les lignes de la pharmacie du contexte. `FORCE ROW LEVEL SECURITY`
   s'applique aussi au propriétaire des tables.
2. **Rôle applicatif sans contournement.** L'API se connecte avec le compte
   propriétaire mais bascule chaque connexion sur `technova_app`
   (`NOSUPERUSER NOBYPASSRLS`) via l'option `-c role=` du pool. Au démarrage,
   `rlsEnforced()` vérifie le rôle effectif : **en production l'API refuse de
   démarrer** si ce rôle contourne la RLS (superutilisateur, `BYPASSRLS`,
   `DB_APP_ROLE` vide). Le périmètre (`app.tenant_id`) est posé par
   transaction (`set_config(..., true)`), jamais par session.
3. **Clés étrangères composites** `(tenant_id, id)` entre tables d'une
   pharmacie : même hors RLS, une ligne ne peut pas référencer celle d'un
   autre locataire.

Sans périmètre, la base ne renvoie rien et refuse d'écrire : un oubli échoue
fermé. Les travaux hors requête (planificateurs, amorçage) passent par
`asSystem` / `asTenant` / `forEachTenant`. Les tests `isolation.test.ts`
attaquent ces règles (pharmacie A contre B, en HTTP et en SQL brut).

À l'intérieur d'une pharmacie, les données rattachées à une agence sont
filtrées par les agences accessibles à l'utilisateur (`branchIds`, ou toutes
si « accès à toutes les agences »).

## Authentification

- Mots de passe : bcrypt (`BCRYPT_ROUNDS`, 12 par défaut), 10 caractères au
  moins avec majuscule, minuscule et chiffre. Verrouillage après
  `MAX_LOGIN_ATTEMPTS` échecs pendant `LOGIN_LOCKOUT_MINUTES`.
- Jeton d'accès JWT de 15 minutes, gardé **en mémoire** par les clients
  (jamais dans `localStorage`). Jeton de rafraîchissement opaque, haché en
  base, en cookie `httpOnly` (`technova_rt` pour les pharmacies, chemin
  `/api/v1/auth` ; `technova_prt` pour la console, chemin `/api/v1/platform/auth`,
  `sameSite=strict`), `secure` en production. Rotation à chaque usage ; la
  réutilisation d'un jeton déjà tourné, passé un court délai de grâce
  (`REFRESH_REUSE_GRACE_SECONDS`, pour deux onglets qui rafraîchissent en même
  temps), révoque toute la famille de sessions (`TOKEN_REUSE_DETECTED`, audité).
- Second facteur TOTP (pharmacies et console) : secret chiffré AES-256-GCM
  avec `APP_ENCRYPTION_KEY`, codes de secours hachés, un pas de temps ne sert
  qu'une fois.
- Comptes TECHNOTCHAD et comptes des pharmacies sont deux royaumes distincts
  (`realm` du jeton, audience, cookie, application) : un jeton de pharmacie
  n'ouvre aucune route `/platform`, et inversement. Le courriel de connexion
  d'une pharmacie est unique sur toute la plateforme.
- Mot de passe temporaire (réinitialisation par TECHNOTCHAD, amorçage en
  production) : le compte ne peut rien faire d'autre que le changer.

## Autorisation

- Pharmacies : RBAC. Chaque route déclare sa permission (`@Permissions`) ; les
  rôles livrés (administrateur, gérant, pharmacien, caissier, magasinier,
  comptable) sont resynchronisés à chaque amorçage, les rôles personnalisés
  relèvent de la fonctionnalité `ADVANCED_PERMISSIONS`.
- Plan et licence : les routes réservées portent `@RequireFeature` (403
  `FEATURE_NOT_IN_PLAN`) ; les limites (utilisateurs, agences, entrepôts,
  produits) lèvent `PLAN_LIMIT_REACHED`. Une licence expirée passe en **lecture
  seule** pendant son délai de grâce (écritures refusées, 402
  `LICENSE_READ_ONLY`), puis **bloquée** (402 `LICENSE_INACTIVE`) ; une
  pharmacie suspendue ou résiliée est bloquée.
- Console : permissions par rôle TECHNOTCHAD (propriétaire, administrateur,
  support, facturation).
- Clés d'API (fonctionnalité `API`) : intégrations **en lecture seule** —
  portées limitées à `view`, `export`, `print`, hors comptes, rôles, clés et
  paramètres, jamais au-delà des droits du créateur ; les méthodes d'écriture
  sont refusées. La clé n'est montrée qu'une fois et conservée hachée ; sa
  dernière utilisation (date, adresse) est enregistrée ; révocable à tout
  moment.

## Règles métier tenues par la base

Les règles qui protègent l'argent et le stock sont écrites en SQL, pas
seulement dans les services : stock jamais négatif (sauf entrepôt autorisé),
vente validée immuable et jamais supprimée, lignes de vente figées, solde
toujours égal à total − retours − payé, crédit réservé à un client enregistré,
session de caisse close immuable, une seule session ouverte par caisse,
quantité délivrée d'une ordonnance jamais supérieure à la prescrite, journal
d'audit et mouvements de trésorerie en ajout seul.

## Journal d'audit

Chaque écriture enregistre sa ligne d'audit dans la même transaction (une
action sans audit n'existe pas). Les champs sensibles (mots de passe, jetons,
secrets) sont masqués. Les lignes sont chaînées par empreinte SHA-256 et la
table est en ajout seul (déclencheur) ; la console vérifie la chaîne et
signale la première rupture. Refus de permission et de licence sont eux aussi
journalisés.

## Surface HTTP

- `helmet`, CORS limité à `FRONTEND_URL` et `CORS_EXTRA_ORIGINS` (la console),
  `trust proxy` pour l'adresse réelle derrière nginx.
- Limitation de débit : 900 requêtes par minute et par adresse ; 40 tentatives
  par 15 minutes sur la connexion, le second facteur, l'oubli et la
  réinitialisation du mot de passe (pharmacies et console) et l'inscription
  libre.
- Entrées validées par zod à la frontière ; montants en décimaux exacts.
- Téléversements : type détecté sur le contenu (pas sur l'extension), taille
  plafonnée, nom de fichier aléatoire (UUID v4). Les fichiers (logos, images
  produits, justificatifs de dépense, documents fournisseurs) sont servis sans
  session à une adresse impossible à deviner : c'est un compromis assumé, une
  balise `<img>` ou un lien ne pouvant pas porter le jeton en mémoire. Ne pas y
  déposer de document plus sensible que ceux-là.
- La console est une application et un port à part ; en production, la
  publier derrière un VPN ou un filtrage d'adresses (voir DEPLOYMENT.md).

## Secrets et configuration

L'API refuse de démarrer en production si `JWT_SECRET`,
`JWT_REFRESH_SECRET` ou `APP_ENCRYPTION_KEY` gardent le marqueur `dev-only`,
ou si les deux secrets JWT sont identiques. L'amorçage refuse de créer le
propriétaire de la plateforme sans `SEED_PLATFORM_PASSWORD` robuste, et ce
compte doit changer son mot de passe à la première connexion. `.env` n'est
jamais versionné.

## Signaler une vulnérabilité

Écrire à TECHNOTCHAD (support@technotchad.com) sans publier les détails ;
une réponse est donnée sous 72 heures ouvrées.
