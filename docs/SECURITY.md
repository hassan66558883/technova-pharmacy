# Sécurité

## Authentification

- **Mots de passe** hachés avec bcrypt (12 tours par défaut, `BCRYPT_ROUNDS`).
  Politique : 10 caractères minimum, majuscule, minuscule, chiffre. Jamais
  stockés, journalisés ni renvoyés en clair ; le journal d'audit masque tout
  champ nommé mot de passe, jeton ou secret.
- **Verrouillage** après `MAX_LOGIN_ATTEMPTS` échecs (5) pendant
  `LOGIN_LOCKOUT_MINUTES` (15). La réponse est identique pour un courriel inconnu
  et un mot de passe faux, et un courriel inconnu coûte le même temps de calcul.
- **Jetons d'accès** JWT HS256 de 15 minutes, portés en mémoire par le client
  (jamais dans `localStorage`).
- **Jetons de rafraîchissement** : chaînes aléatoires de 48 octets, stockées
  hachées (SHA-256), dans un cookie `httpOnly` `SameSite=Lax` `Secure` limité à
  `/api/v1/auth`. Tournés à chaque usage ; un jeton rejoué hors de la fenêtre de
  grâce révoque toute la famille (session) et audite `TOKEN_REUSE_DETECTED`.
- **MFA/TOTP** (RFC 6238) : secret chiffré au repos en AES-256-GCM
  (`APP_ENCRYPTION_KEY`), QR code d'enrôlement, dix codes de secours hachés à
  usage unique, un code TOTP ne sert qu'une fois (pas de temps mémorisé). Un
  défi signé de 5 minutes sépare le mot de passe accepté du code. Un
  administrateur peut réinitialiser le second facteur d'un collaborateur
  (audité).
- **Sessions** : liste et révocation par l'utilisateur ; un changement de mot de
  passe, une désactivation ou une réinitialisation révoquent toutes les sessions.

## Autorisation (RBAC)

- Permissions granulaires `module.action` (voir, créer, modifier, supprimer,
  approuver, rejeter, annuler, exporter, imprimer, plus quelques actions métier
  : ajuster, transférer, réceptionner, libérer, bloquer, comptabiliser).
- Treize rôles livrés, modifiables ; `SUPER_ADMIN` détient le joker `*` et est
  immuable ; les rôles système ne se suppriment pas.
- Contrôle **côté API** (`@Permissions`, `PermissionsGuard`, refus audité) et
  **côté client** (`can()`, gardes de routes) — le client cache, l'API refuse.
- Les permissions sont relues en base à chaque requête : un changement de rôle
  est effectif immédiatement.

## Protection des entrées

- Validation zod à la frontière de chaque route (corps, requête, paramètres) ;
  les champs fautifs sont nommés.
- Prisma paramètre toutes les requêtes ; les rares requêtes brutes utilisent des
  paramètres liés (`$queryRaw` tagué), jamais de concaténation.
- Fichiers téléversés : type détecté par signature d'octets (pas par l'extension
  déclarée), SVG refusés s'ils contiennent un script, nom aléatoire sur disque,
  taille bornée, servis sous un dossier dédié.
- `helmet` pour les en-têtes, CORS restreint à `FRONTEND_URL` et
  `CORS_EXTRA_ORIGINS`, limitation de débit (900 req/min générale, 40/15 min sur
  connexion, MFA, réinitialisation).
- Le client React échappe tout rendu ; aucune injection d'HTML.

## Journalisation et audit

- Journal applicatif structuré (pino) avec masquage des en-têtes
  `authorization`/`cookie` et des champs sensibles.
- Journal d'audit en ajout seul, chaîné par hachage, non modifiable par les
  utilisateurs (aucune route d'écriture, déclencheur SQL) — voir
  [ARCHITECTURE.md](ARCHITECTURE.md).

## Secrets et configuration

- Aucun secret dans le client ; tout vient de `.env` côté serveur.
- `JWT_SECRET`, `JWT_REFRESH_SECRET`, `APP_ENCRYPTION_KEY` : générés
  aléatoirement, distincts, 32 caractères minimum ; l'API refuse de démarrer en
  production avec les valeurs de développement (`env.ts` et `preflight.mjs`).
- Base de données : un rôle applicatif propriétaire d'une seule base, pas de
  superutilisateur à l'exécution.

## Sauvegardes et reprise

Voir [BACKUP.md](BACKUP.md) : sauvegarde quotidienne vérifiée par relecture,
rétention configurable, procédure de restauration documentée.

## Liste de contrôle avant mise en production

1. `.env` : secrets générés, `SEED_DEMO_USERS=false`, `FRONTEND_URL` en https.
2. `npm run preflight` sur le serveur : zéro problème.
3. Changer le mot de passe du super administrateur, activer sa MFA.
4. Créer les comptes nommés ; ne jamais partager un compte.
5. Vérifier qu'une première sauvegarde est VERIFIED dans Système.
