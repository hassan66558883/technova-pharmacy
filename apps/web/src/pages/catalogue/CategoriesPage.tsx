import { zodResolver } from "@hookform/resolvers/zod";
import { createCategorySchema } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, FolderTree, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { CatalogueSettingsPanel } from "./CatalogueSettingsPage";
import { descendantIds, FormAlert, localName, nullable, type CategoryRow } from "./shared";

type Tab = "categories" | "settings";

interface TreeNode {
  row: CategoryRow;
  children: TreeNode[];
}

/** Replie la liste plate en arbre ; une catégorie dont le parent manque remonte à la racine. */
function buildTree(rows: CategoryRow[], language: string): TreeNode[] {
  const byParent = new Map<string | null, CategoryRow[]>();
  const ids = new Set(rows.map((r) => r.id));
  for (const row of rows) {
    const key = row.parentId && ids.has(row.parentId) ? row.parentId : null;
    byParent.set(key, [...(byParent.get(key) ?? []), row]);
  }
  const collator = new Intl.Collator(language);
  const build = (parentId: string | null): TreeNode[] =>
    (byParent.get(parentId) ?? [])
      .sort((a, b) => collator.compare(localName(a, language), localName(b, language)))
      .map((row) => ({ row, children: build(row.id) }));
  return build(null);
}

export function CategoriesPage() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("categories");
  const [modal, setModal] = useState<{ category: CategoryRow | null; parentId: string | null } | null>(null);
  const [deleting, setDeleting] = useState<CategoryRow | null>(null);

  const categories = useQuery({ queryKey: ["categories"], queryFn: () => api<CategoryRow[]>("/categories") });
  const tree = useMemo(() => buildTree(categories.data ?? [], i18n.language), [categories.data, i18n.language]);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["categories"] });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/categories/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("catalogue.categories.deleted"));
      setDeleting(null);
      void invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => (
    <li key={node.row.id}>
      <div className="hover:bg-brand-50/40 border-ink-100 flex flex-wrap items-center gap-3 border-b px-4 py-2.5 transition-colors" style={{ paddingInlineStart: `${1 + depth * 1.5}rem` }}>
        {depth > 0 ? <ChevronRight className="text-ink-300 size-3.5 shrink-0 rtl:rotate-180" aria-hidden /> : <FolderTree className="text-brand-500 size-4 shrink-0" aria-hidden />}
        <div className="min-w-0 flex-1">
          <p className="text-ink-900 font-semibold">
            {localName(node.row, i18n.language)}
            <span className="text-ink-400 ms-2 font-mono text-xs font-normal">{node.row.code}</span>
          </p>
          {node.row.description ? <p className="text-ink-500 truncate text-xs">{node.row.description}</p> : null}
        </div>
        <span className="text-ink-500 tabular text-xs">{t("catalogue.categories.productCount", { count: node.row.productCount })}</span>
        <StatusBadge status={node.row.status} />
        <span className="flex gap-1">
          {can("categories.create") ? <IconButton label={t("catalogue.categories.newChild")} icon={<Plus className="size-4" aria-hidden />} onClick={() => setModal({ category: null, parentId: node.row.id })} /> : null}
          {can("categories.update") ? <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setModal({ category: node.row, parentId: node.row.parentId })} /> : null}
          {can("categories.delete") ? (
            <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={node.row.productCount > 0 || node.row.childCount > 0} onClick={() => setDeleting(node.row)} />
          ) : null}
        </span>
      </div>
      {node.children.length > 0 ? <ul>{node.children.map((child) => renderNode(child, depth + 1))}</ul> : null}
    </li>
  );

  const showSettings = can("settings.view");

  return (
    <>
      <PageHeader
        title={t("catalogue.categories.title")}
        subtitle={t("catalogue.categories.subtitle")}
        actions={
          tab === "categories" && can("categories.create") ? (
            <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setModal({ category: null, parentId: null })}>
              {t("catalogue.categories.new")}
            </Button>
          ) : null
        }
      />
      <PageTabs
        value={tab}
        onChange={setTab}
        label={t("catalogue.categories.title")}
        options={[
          { value: "categories", label: t("catalogue.categories.tab"), count: categories.data?.length },
          ...(showSettings ? [{ value: "settings" as const, label: t("catalogue.settings.tab") }] : []),
        ]}
      />
      <TabPanel className={tab === "settings" ? "p-5" : ""}>
        {tab === "settings" ? (
          <CatalogueSettingsPanel />
        ) : categories.isLoading ? (
          <div className="p-5">
            <TableSkeleton rows={6} columns={3} />
          </div>
        ) : tree.length === 0 ? (
          <EmptyState title={t("catalogue.categories.empty")} description={t("catalogue.categories.emptyHint")} />
        ) : (
          <ul className="last:[&>li>div]:border-b-0">{tree.map((node) => renderNode(node, 0))}</ul>
        )}
      </TabPanel>

      {modal ? (
        <CategoryModal
          category={modal.category}
          parentId={modal.parentId}
          all={categories.data ?? []}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            void invalidate();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        title={t("catalogue.categories.delete")}
        message={t("catalogue.categories.deleteConfirm", { name: deleting?.name })}
        destructive
        loading={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  );
}

const categoryForm = createCategorySchema.extend({
  nameAr: z.string().trim().max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  parentId: z.string().optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]),
});
type CategoryValues = z.infer<typeof categoryForm>;

function CategoryModal({ category, parentId, all, onClose, onSaved }: { category: CategoryRow | null; parentId: string | null; all: CategoryRow[]; onClose: () => void; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const excluded = category ? descendantIds(all, category.id) : new Set<string>();
  const form = useForm<CategoryValues>({
    resolver: zodResolver(categoryForm),
    defaultValues: category
      ? { code: category.code, name: category.name, nameAr: category.nameAr ?? "", description: category.description ?? "", parentId: category.parentId ?? "", status: category.status as CategoryValues["status"] }
      : { code: "", name: "", nameAr: "", description: "", parentId: parentId ?? "", status: "ACTIVE" },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = { code: values.code, name: values.name, nameAr: nullable(values.nameAr), description: nullable(values.description), parentId: nullable(values.parentId), status: values.status };
      if (category) await api(`/categories/${category.id}`, { method: "PATCH", body });
      else await api("/categories", { method: "POST", body });
      toast.success(t("catalogue.categories.saved"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={category ? t("catalogue.categories.edit") : t("catalogue.categories.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="category-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="category-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <FormAlert message={formError} className="sm:col-span-2" />
        <Input label={t("common.code")} required error={errors.code ? t("catalogue.common.invalidCode") : undefined} {...form.register("code")} />
        <Select label={t("catalogue.categories.parent")} {...form.register("parentId")}>
          <option value="">{t("catalogue.categories.noParent")}</option>
          {all
            .filter((c) => !excluded.has(c.id))
            .map((c) => (
              <option key={c.id} value={c.id}>
                {localName(c, i18n.language)}
              </option>
            ))}
        </Select>
        <Input label={t("common.name")} required error={errors.name ? t("common.required") : undefined} {...form.register("name")} />
        <Input label={t("catalogue.common.nameAr")} dir="rtl" {...form.register("nameAr")} />
        <Textarea label={t("common.description")} wrapperClassName="sm:col-span-2" rows={2} {...form.register("description")} />
        {category ? (
          <Select label={t("common.status")} {...form.register("status")}>
            <option value="ACTIVE">{t("status.ACTIVE")}</option>
            <option value="INACTIVE">{t("status.INACTIVE")}</option>
          </Select>
        ) : null}
      </form>
    </Modal>
  );
}
