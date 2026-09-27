# TECHNOVA PHARMACY — conventions du dépôt

Plateforme SaaS multi-pharmacies de TECHNOTCHAD (« Smart Solutions. Real
Transformation. »). PostgreSQL, NestJS, React. Langues officielles : **français (défaut) et
arabe** (de droite à gauche) — aucune autre langue, pas d'anglais. Chaque pharmacie est un locataire isolé par la
RLS ; TECHNOTCHAD administre le parc depuis `apps/admin`.

## Arborescence

- `packages/shared` — constantes (permissions, rôles, statuts, paramètres, fonctionnalités, plans), schémas zod, types API, arithmétique monétaire exacte. **Reconstruire après modification : `npm run build -w @technova/shared`.**
- `apps/api` — NestJS (ESM, imports avec suffixe `.js`), Prisma 7 + `@prisma/adapter-pg`, zod à la frontière. Port 4300.
- `apps/web` — client des pharmacies : React 19, Vite, Tailwind 4, TanStack Query, i18next, PWA. Port 5190.
- `apps/admin` — console TECHNOTCHAD (routes `/platform/*`, session et cookie propres). Port 5191.
- `scripts/dev-db.ts` — PostgreSQL embarqué (`npm run db:dev`, port 5450, bases `technova_pharmacy` et `technova_pharmacy_test`).

## Isolation multi-pharmacie — à respecter partout

- Chaque table métier porte `tenant_id DEFAULT current_tenant_id()` et une politique RLS **forcée**. L'API se connecte avec le compte propriétaire puis bascule chaque connexion sur `technova_app` (`NOBYPASSRLS`, option `-c role=` du pool).
- Le périmètre vient du contexte : une requête HTTP authentifiée tourne dans le périmètre de sa pharmacie (`scopeMiddleware`). Hors requête (planificateur, amorçage, script), **toujours** passer par `asTenant(tenantId, fn)` ou `asSystem(fn)` de `src/core/db.ts` ; une passe par pharmacie se fait avec `forEachTenant(job, pass)` de `src/core/tenant-jobs.ts`. Sans périmètre, la RLS ne laisse rien voir — en silence.
- Les clés étrangères entre tables d'une pharmacie sont composites `(tenant_id, id)` : une ligne ne peut pas pointer chez un autre locataire.
- Agences : `branchWhere(actor, branchId)` / `assertBranchAccess(actor, branchId)` de `src/core/branches.ts` sur toute liste ou lecture rattachée à une agence.
- Licence : l'accès est `FULL`, `READ_ONLY` (écritures refusées, 402) ou `BLOCKED`. Une route réservée à un plan porte `@RequireFeature("CODE")` ; une règle de plan dans un service lève `FEATURE_NOT_IN_PLAN`. Limites : `assertWithinLimit`.

## Règles de code — API

- Un module = `src/modules/<nom>/` avec module, contrôleur(s), service(s) ; l'enregistrer dans `src/app.module.ts`.
- Validation : `@ZBody(schema)`, `@ZQuery(schema)`, `@ZParams(schema)`. Les schémas vivent dans `packages/shared/src/schemas/` et sont exportés depuis `packages/shared/src/index.ts`.
- Autorisation : `@Permissions("module.action")` (ou `@AnyPermission`) sur chaque route ; les clés existent dans `PERMISSION_CATALOGUE`. Côté console : `@PlatformRoute()` + `@PlatformPermissions(...)`.
- Acteur : `@Actor() actor: RequestActor` (identité, `tenantId`, `branchId`, `branchIds`, `features`, permissions), `@Auditor() auditor: AuditActor`.
- Toute écriture passe par `transaction(async (tx) => { … ; await recordAudit(tx, auditor, {...}) })`. Une action sans ligne d'audit est un bogue.
- Réponses : renvoyer la donnée nue ; listes `paginated(rows, { page, pageSize, total })` ; message `withMessage(data, "…")` ; les POST d'action portent `@HttpCode(200)`.
- Erreurs : `NotFoundError`, `BusinessRuleError(message, code, { messageKey: "errors.xxx", messageParams })`, `ValidationError`, `ForbiddenError`, `ConflictError`. Chaque `messageKey` a sa traduction **fr et en** (section `errors` d'un fichier de `apps/web/src/locales/`).
- Argent : chaînes décimales `"12500.00"` et `money.*` ; quantités `quantity.*` (3 décimales). Jamais de flottant.
- Numérotation : `nextDocumentNumber(tx, tenantId, "SALE")` → `TCK-2026-000001` (préfixes dans `DOCUMENT_TYPES`, séquence par pharmacie).
- Stock : **jamais de quantité modifiée directement** ; tout passe par `StockService.applyMovement` (et `allocateFefo` pour choisir les lots).
- Une vente décide elle-même prix, remise, taxe, lots et coût : le client n'envoie que produits, quantités et encaissements.
- Schéma : statuts en `String` + CHECK SQL ; `uuid(7)` ; `snake_case` via `@map`. Les garde-fous (contraintes, déclencheurs d'immuabilité, RLS) vivent dans la migration SQL.
- Tests : `tests/integration/<module>.test.ts` avec `seedTestCompany()`, `testApp()`, `tokenFor()` (`tests/fixtures/company.ts`) ; le client `owner` n'a pas de RLS et sert à préparer et à vérifier. Les règles sont aussi attaquées en SQL brut.

## Règles de code — clients

- Pages dans `src/pages/`, routes dans `src/App.tsx` (chemins en français : `/caisse`, `/ventes`, `/ordonnances`…), navigation dans `src/layouts/AppLayout.tsx` (`ready: true`, `feature`), gardes `guarded(perms, el, { feature })`.
- Composants existants seulement (`Button`, `Input`, `Select`, `Modal`, `TableShell`, `StatusBadge`, `SectionCard`, `Detail`…) ; pas de second système.
- Données : `useQuery` + `api<T>()` / `apiList<T>()` ; erreurs `apiErrorMessage(error, t)` ; toasts `useToast()`.
- **Traductions** : `src/locales/fr/<module>.json` et `src/locales/ar/<module>.json` avec les mêmes clés, plus en arabe les pluriels `_zero`/`_two`/`_few`/`_many` de chaque clé `_other` (un test le vérifie, paramètres `{{…}}` compris). Aucun texte en dur. En arabe, `dir="rtl"`, police Noto Sans Arabic, chiffres latins (`ar-TD-u-nu-latn`) ; les icônes directionnelles portent `rtl:rotate-180`.
- Couleurs : jetons `brand-*`, `ink-*`, `good-*`, `warn-*`, `bad-*` (nuances 50, 100, 500, 700). Marque : `public/brand/mark.svg`, `public/brand/logo-full.svg`.

## Vérifier avant de livrer

```bash
npm run build -w @technova/shared
npm run typecheck
npm run test:api
npm run test -w @technova/web
npm run test -w @technova/admin
```
