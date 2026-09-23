import { zodResolver } from "@hookform/resolvers/zod";
import { createManufacturerSchema, emailSchema, phoneSchema } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { FormAlert, localName, nullable, SearchInput, type ManufacturerRow } from "./shared";

export function ManufacturersPage() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListQuery();
  const [modal, setModal] = useState<ManufacturerRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<ManufacturerRow | null>(null);

  const manufacturers = useQuery({
    queryKey: ["manufacturers", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<ManufacturerRow>("/fabricants", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["manufacturers"] });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/fabricants/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("catalogue.manufacturers.deleted"));
      setDeleting(null);
      void invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const rows = manufacturers.data?.data ?? [];
  return (
    <>
      <PageHeader
        title={t("catalogue.manufacturers.title")}
        subtitle={t("catalogue.manufacturers.subtitle")}
        actions={
          can("manufacturers.create") ? (
            <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setModal("new")}>
              {t("catalogue.manufacturers.new")}
            </Button>
          ) : null
        }
      />
      <Toolbar>
        <SearchInput value={list.search} onChange={list.setSearch} placeholder={t("catalogue.manufacturers.searchPlaceholder")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-36">
          <option value="">{t("common.all")}</option>
          <option value="ACTIVE">{t("status.ACTIVE")}</option>
          <option value="INACTIVE">{t("status.INACTIVE")}</option>
        </Select>
      </Toolbar>

      {manufacturers.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("catalogue.manufacturers.empty")} description={t("catalogue.manufacturers.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="52rem">
          <thead>
            <tr>
              <Th>{t("common.code")}</Th>
              <Th>{t("common.name")}</Th>
              <Th>{t("common.country")}</Th>
              <Th>{t("catalogue.manufacturers.licenseNumber")}</Th>
              <Th align="end">{t("catalogue.common.products")}</Th>
              <Th>{t("common.status")}</Th>
              <Th align="end">{t("common.actions")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={can("manufacturers.update") ? () => setModal(row) : undefined}>
                <Td className="font-mono text-xs">{row.code}</Td>
                <Td>
                  <p className="text-ink-900 font-semibold">{localName(row, i18n.language)}</p>
                  <p className="text-ink-500 text-xs">{[row.email, row.phone].filter(Boolean).join(" · ")}</p>
                </Td>
                <Td>{row.country ?? "—"}</Td>
                <Td className="font-mono text-xs">{row.licenseNumber ?? "—"}</Td>
                <Td align="end" className="tabular">
                  {row.productCount}
                </Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
                <Td align="end">
                  <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    {can("manufacturers.update") ? <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setModal(row)} /> : null}
                    {can("manufacturers.delete") ? (
                      <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={row.productCount > 0 || row.brandCount > 0} onClick={() => setDeleting(row)} />
                    ) : null}
                  </span>
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {manufacturers.data ? <Pagination {...manufacturers.data.meta} onPageChange={list.setPage} /> : null}

      {modal ? (
        <ManufacturerModal
          manufacturer={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            void invalidate();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        title={t("catalogue.manufacturers.delete")}
        message={t("catalogue.manufacturers.deleteConfirm", { name: deleting?.name })}
        destructive
        loading={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  );
}

const text = (max: number) => z.string().trim().max(max).optional();
const manufacturerForm = createManufacturerSchema.extend({
  nameAr: text(160),
  country: text(80),
  address: text(300),
  phone: phoneSchema.or(z.literal("")).optional(),
  email: emailSchema.or(z.literal("")).optional(),
  website: text(200),
  licenseNumber: text(80),
  notes: text(2000),
  status: z.enum(["ACTIVE", "INACTIVE"]),
});
type ManufacturerValues = z.infer<typeof manufacturerForm>;

function ManufacturerModal({ manufacturer, onClose, onSaved }: { manufacturer: ManufacturerRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const m = manufacturer;
  const form = useForm<ManufacturerValues>({
    resolver: zodResolver(manufacturerForm),
    defaultValues: m
      ? {
          code: m.code,
          name: m.name,
          nameAr: m.nameAr ?? "",
          country: m.country ?? "",
          address: m.address ?? "",
          phone: m.phone ?? "",
          email: m.email ?? "",
          website: m.website ?? "",
          licenseNumber: m.licenseNumber ?? "",
          notes: m.notes ?? "",
          status: m.status as ManufacturerValues["status"],
        }
      : { code: "", name: "", nameAr: "", country: "", address: "", phone: "", email: "", website: "", licenseNumber: "", notes: "", status: "ACTIVE" },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = {
        code: values.code,
        name: values.name,
        nameAr: nullable(values.nameAr),
        country: nullable(values.country),
        address: nullable(values.address),
        phone: nullable(values.phone),
        email: nullable(values.email),
        website: nullable(values.website),
        licenseNumber: nullable(values.licenseNumber),
        notes: nullable(values.notes),
        status: values.status,
      };
      if (m) await api(`/fabricants/${m.id}`, { method: "PATCH", body });
      else await api("/fabricants", { method: "POST", body });
      toast.success(t("catalogue.manufacturers.saved"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={m ? t("catalogue.manufacturers.edit") : t("catalogue.manufacturers.new")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="manufacturer-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="manufacturer-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <FormAlert message={formError} className="sm:col-span-2" />
        <Input label={t("common.code")} required error={errors.code ? t("catalogue.common.invalidCode") : undefined} {...form.register("code")} />
        <Input label={t("common.country")} {...form.register("country")} />
        <Input label={t("common.name")} required error={errors.name ? t("common.required") : undefined} {...form.register("name")} />
        <Input label={t("catalogue.common.nameAr")} dir="rtl" {...form.register("nameAr")} />
        <Input label={t("common.address")} wrapperClassName="sm:col-span-2" {...form.register("address")} />
        <Input label={t("common.phone")} error={errors.phone ? t("common.invalidPhone") : undefined} {...form.register("phone")} />
        <Input label={t("auth.email")} type="email" error={errors.email ? t("common.invalidEmail") : undefined} {...form.register("email")} />
        <Input label={t("catalogue.manufacturers.website")} {...form.register("website")} />
        <Input label={t("catalogue.manufacturers.licenseNumber")} hint={t("catalogue.manufacturers.licenseHint")} {...form.register("licenseNumber")} />
        <Textarea label={t("catalogue.manufacturers.notes")} wrapperClassName="sm:col-span-2" rows={2} {...form.register("notes")} />
        {m ? (
          <Select label={t("common.status")} {...form.register("status")}>
            <option value="ACTIVE">{t("status.ACTIVE")}</option>
            <option value="INACTIVE">{t("status.INACTIVE")}</option>
          </Select>
        ) : null}
      </form>
    </Modal>
  );
}
