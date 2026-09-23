import { zodResolver } from "@hookform/resolvers/zod";
import { createBrandSchema } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { FormAlert, localName, nullable, SearchInput, useCatalogueReferences, type BrandRow } from "./shared";

export function BrandsPage() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListQuery();
  const [modal, setModal] = useState<BrandRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<BrandRow | null>(null);

  const brands = useQuery({
    queryKey: ["brands", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<BrandRow>("/marques", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["brands"] });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/marques/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("catalogue.brands.deleted"));
      setDeleting(null);
      void invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const rows = brands.data?.data ?? [];
  return (
    <>
      <PageHeader
        title={t("catalogue.brands.title")}
        subtitle={t("catalogue.brands.subtitle")}
        actions={
          can("brands.create") ? (
            <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setModal("new")}>
              {t("catalogue.brands.new")}
            </Button>
          ) : null
        }
      />
      <Toolbar>
        <SearchInput value={list.search} onChange={list.setSearch} placeholder={t("catalogue.brands.searchPlaceholder")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-36">
          <option value="">{t("common.all")}</option>
          <option value="ACTIVE">{t("status.ACTIVE")}</option>
          <option value="INACTIVE">{t("status.INACTIVE")}</option>
        </Select>
      </Toolbar>

      {brands.isLoading ? (
        <TableSkeleton columns={5} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("catalogue.brands.empty")} description={t("catalogue.brands.emptyHint")} />
        </div>
      ) : (
        <TableShell>
          <thead>
            <tr>
              <Th>{t("common.code")}</Th>
              <Th>{t("common.name")}</Th>
              <Th>{t("catalogue.products.manufacturer")}</Th>
              <Th align="end">{t("catalogue.common.products")}</Th>
              <Th>{t("common.status")}</Th>
              <Th align="end">{t("common.actions")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={can("brands.update") ? () => setModal(row) : undefined}>
                <Td className="font-mono text-xs">{row.code}</Td>
                <Td>
                  <p className="text-ink-900 font-semibold">{localName(row, i18n.language)}</p>
                  {row.nameAr && i18n.language !== "ar" ? (
                    <p className="text-ink-500 text-xs" dir="rtl">
                      {row.nameAr}
                    </p>
                  ) : null}
                </Td>
                <Td>{row.manufacturer?.name ?? "—"}</Td>
                <Td align="end" className="tabular">
                  {row.productCount}
                </Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
                <Td align="end">
                  <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    {can("brands.update") ? <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setModal(row)} /> : null}
                    {can("brands.delete") ? <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={row.productCount > 0} onClick={() => setDeleting(row)} /> : null}
                  </span>
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {brands.data ? <Pagination {...brands.data.meta} onPageChange={list.setPage} /> : null}

      {modal ? (
        <BrandModal
          brand={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            void invalidate();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        title={t("catalogue.brands.delete")}
        message={t("catalogue.brands.deleteConfirm", { name: deleting?.name })}
        destructive
        loading={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  );
}

const brandForm = createBrandSchema.extend({ nameAr: z.string().trim().max(120).optional(), manufacturerId: z.string().optional(), status: z.enum(["ACTIVE", "INACTIVE"]) });
type BrandValues = z.infer<typeof brandForm>;

function BrandModal({ brand, onClose, onSaved }: { brand: BrandRow | null; onClose: () => void; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const refs = useCatalogueReferences();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<BrandValues>({
    resolver: zodResolver(brandForm),
    defaultValues: brand
      ? { code: brand.code, name: brand.name, nameAr: brand.nameAr ?? "", manufacturerId: brand.manufacturerId ?? "", status: brand.status as BrandValues["status"] }
      : { code: "", name: "", nameAr: "", manufacturerId: "", status: "ACTIVE" },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = { code: values.code, name: values.name, nameAr: nullable(values.nameAr), manufacturerId: nullable(values.manufacturerId), status: values.status };
      if (brand) await api(`/marques/${brand.id}`, { method: "PATCH", body });
      else await api("/marques", { method: "POST", body });
      toast.success(t("catalogue.brands.saved"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={brand ? t("catalogue.brands.edit") : t("catalogue.brands.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="brand-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="brand-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <FormAlert message={formError} className="sm:col-span-2" />
        <Input label={t("common.code")} required error={errors.code ? t("catalogue.common.invalidCode") : undefined} {...form.register("code")} />
        <Select label={t("catalogue.products.manufacturer")} {...form.register("manufacturerId")}>
          <option value="">—</option>
          {refs.manufacturers.map((m) => (
            <option key={m.id} value={m.id}>
              {localName(m, i18n.language)}
            </option>
          ))}
        </Select>
        <Input label={t("common.name")} required error={errors.name ? t("common.required") : undefined} {...form.register("name")} />
        <Input label={t("catalogue.common.nameAr")} dir="rtl" {...form.register("nameAr")} />
        {brand ? (
          <Select label={t("common.status")} {...form.register("status")}>
            <option value="ACTIVE">{t("status.ACTIVE")}</option>
            <option value="INACTIVE">{t("status.INACTIVE")}</option>
          </Select>
        ) : null}
      </form>
    </Modal>
  );
}
