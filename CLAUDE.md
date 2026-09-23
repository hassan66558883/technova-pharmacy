# Afrique Pharma ERP — conventions du dépôt

Système autonome de gestion d'un distributeur médical et pharmaceutique.
Cahier des charges : sans Odoo, PostgreSQL, NestJS, React, **français (défaut)
et arabe (RTL) uniquement — aucun texte anglais visible**, MFA, RBAC, audit
chaîné, lots/expiration/FEFO, multi-entrepôts, achats, ventes, livraisons,
retours, finance, réglementation, rapports.

## Arborescence

- `packages/shared` — constantes (permissions, rôles, statuts, paramètres), schémas zod, types API, arithmétique monétaire exacte. Importé par l'API et le client. **Reconstruire après modification : `npm run build -w @medpharma/shared`.**
- `apps/api` — NestJS 12 (ESM, `module: NodeNext`, imports avec suffixe `.js`), Prisma 7 + `@prisma/adapter-pg`, zod à la frontière.
- `apps/web` — React 19, Vite, Tailwind 4, TanStack Query, react-hook-form, i18next.
- `scripts/dev-db.ts` — PostgreSQL embarqué de développement (`npm run db:dev`, port 5449).
- **Copie de MedPharmat** (`C:\Users\DELL\medpharma`, à ne jamais modifier) : ports propres 5449 / 4200 / 5184 pour tourner à côté de l'original.

## Règles de code — API

- Un module = dossier `src/modules/<nom>/` avec `<nom>.module.ts`, `<nom>.controller.ts`, `<nom>.service.ts`. Enregistrer le module dans `src/app.module.ts`.
- Validation : `@ZBody(schema)`, `@ZQuery(schema)`, `@ZParams(schema)` (décorateurs dans `src/core/http/decorators.ts`). Les schémas zod vivent dans `packages/shared/src/schemas/` et sont exportés depuis `packages/shared/src/index.ts`.
- Autorisation : `@Permissions("module.action")` sur chaque route (ou `@AnyPermission`). Les clés doivent exister dans `PERMISSION_CATALOGUE` (`packages/shared/src/constants/permissions.ts`).
- Acteur : `@Actor() actor: RequestActor` (identité, `companyId`, permissions), `@Auditor() auditor: AuditActor` pour l'audit.
- Toute écriture passe par `transaction(async (tx) => { … ; await recordAudit(tx, auditor, {...}) })` (`src/core/db.ts`, `src/core/audit.ts`). Une action sans ligne d'audit est un bogue.
- Réponses : renvoyer la donnée nue ; l'intercepteur emballe `{ success, data }`. Listes : `return paginated(rows, { page, pageSize, total })`. Message : `withMessage(data, "…")`. Les POST d'action (pas de création) portent `@HttpCode(200)`.
- Erreurs : lever `NotFoundError`, `BusinessRuleError(message, code, { messageKey: "errors.xxx" })`, `ValidationError`, `ForbiddenError` (`src/core/errors.ts`). Chaque `messageKey` doit avoir sa traduction fr + ar dans `apps/web/src/locales/*/core.json` (section `errors`) ou dans le fichier du module.
- Argent : chaînes décimales `"12500.00"` et `money.*` de `@medpharma/shared`. Jamais de flottant. Quantités : `quantity.*` (3 décimales). Colonnes Prisma `Decimal @db.Decimal(16, 2)` / `(16, 3)`, toujours converties en chaîne avant de sortir (`.toString()`).
- Numérotation : `nextDocumentNumber(tx, companyId, "INVOICE")` → `MED-FAC-2026-000001` (préfixes dans `DOCUMENT_TYPES`).
- Stock : **jamais de modification directe d'une quantité** ; tout passe par une transaction de stock (`inventory_transactions`) créée par le service de stock.
- Schéma Prisma : statuts en `String` + contrainte CHECK ajoutée dans la migration SQL ; `uuid(7)` ; `snake_case` via `@map` ; `deleted_at` uniquement sur les référentiels. **Ne pas modifier `schema.prisma` dans un agent parallèle** — signaler le besoin. Une migration SQL pure (contraintes, déclencheurs, index) peut être ajoutée par un dossier `prisma/migrations/<horodatage>_<nom>/migration.sql` puis `npx prisma migrate deploy` (et `node scripts/deploy-test-db.mjs`).
- Tests : `tests/integration/<module>.test.ts` avec `seedTestCompany()`, `testApp()`, `tokenFor()` de `tests/fixtures/company.ts`. Les tests attaquent les règles en SQL brut quand une contrainte existe. Pour lancer une suite isolée en parallèle : `node scripts/create-test-db.mjs medpharma_test_<module>` puis `TEST_DATABASE_URL=<url> npx vitest run tests/integration/<module>.test.ts`.

## Règles de code — client web

- Pages dans `src/pages/`, routes dans `src/App.tsx` (chemins en français : `/produits`, `/ventes/commandes`…), entrée de navigation dans `src/layouts/AppLayout.tsx` (`NAV_SECTIONS`, passer `ready: true` quand la page existe), libellé de fil d'Ariane dans `src/components/ui/PageHeader.tsx` (`SEGMENT_LABELS`).
- Composants : `Button`, `IconButton`, `Input`, `Select`, `Textarea`, `Checkbox`, `Toggle`, `Badge`, `StatusBadge`, `StatCard`, `SectionCard`, `ChartCard`, `FormSection`, `Detail`, `Modal`, `ConfirmDialog`, `TableShell/Th/Td/Tr`, `EmptyState`, `Pagination`, `Toolbar`, `PageHeader`, `PageTabs/TabPanel`, graphiques `LineChart/BarChart/DonutChart/Sparkline`. Ne pas créer un second système.
- Données : `useQuery` + `api<T>()` / `apiList<T>()` de `src/services/api.ts` ; erreurs via `apiErrorMessage(error, t)` ; toasts via `useToast()`. État de liste (page, recherche, filtres) via `useListQuery()`.
- Permissions côté client : `const { can } = useAuth()` pour cacher les contrôles ; la route est gardée par `RequirePermission` dans `App.tsx`.
- **Traductions** : chaque module a `src/locales/fr/<module>.json` et `src/locales/ar/<module>.json` avec les mêmes clés, sous un espace de noms propre (`"products": { … }`). Les statuts se traduisent via `status.<CODE>` dans `core.json` ; ajouter les nouveaux codes dans `core.json` (fr et ar). Aucun texte en dur dans un composant, jamais d'anglais.
- Formats : `formatMoney`, `formatDate`, `formatDateTime`, `formatQuantity`, `formatNumber` de `src/utils/format.ts`.
- Marque : vert AFRIQUE PHARMA `brand-600` = `#007f31`, le vert du logo officiel (`docs/sources/afrique-pharma-logo.jpg`) porté par `brand-500` (#009c3c) et assombri en `brand-600` pour le contraste des boutons. Emblème `public/brand/mark.png`, logo complet `public/brand/logo-full.png`, favicon et icônes PWA en sont dérivés. Le vert « bon » des statuts reste distinct ; une série « ouverte » ou secondaire prend l'accent bleu-cyan, jamais le vert de marque à côté du vert « livré ».
- Documents imprimables : un composant `.paper` avec `@media print`, en français ou en arabe selon la langue active.

## Vérifier avant de livrer

```bash
npm run build -w @medpharma/shared
npm run typecheck
npm run test:api          # ou la suite du module sur sa base de test
npm run test -w @medpharma/web
```
