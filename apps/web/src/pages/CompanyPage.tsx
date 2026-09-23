import { zodResolver } from "@hookform/resolvers/zod";
import { CURRENCIES, createBranchSchema, updateCompanySchema } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { FormSection, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiUpload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";

interface Company {
  id: string;
  name: string;
  legalName: string | null;
  code: string;
  currency: string;
  timezone: string;
  logoUrl: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  taxNumber: string | null;
  registrationNumber: string | null;
  licenseNumber: string | null;
}

interface Branch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  isMain: boolean;
  status: string;
}

type Tab = "profile" | "branches";
type CompanyValues = z.infer<typeof updateCompanySchema>;
const branchFormSchema = createBranchSchema.extend({ isMain: z.boolean().optional(), status: z.enum(["ACTIVE", "INACTIVE"]).optional() });
type BranchValues = z.infer<typeof branchFormSchema>;

export function CompanyPage() {
  const { t } = useTranslation();
  const { can, refreshUser } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("profile");
  const [branchModal, setBranchModal] = useState<Branch | "new" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const company = useQuery({ queryKey: ["company"], queryFn: () => api<Company>("/company") });
  const branches = useQuery({ queryKey: ["branches"], queryFn: () => api<Branch[]>("/branches") });

  const form = useForm<CompanyValues>({ resolver: zodResolver(updateCompanySchema) });
  useEffect(() => {
    if (company.data) {
      const { id: _id, logoUrl: _logo, ...rest } = company.data;
      form.reset(rest as CompanyValues);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.data]);

  const save = useMutation({
    mutationFn: (values: CompanyValues) => api<Company>("/company", { method: "PATCH", body: values }),
    onSuccess: () => {
      toast.success(t("company.saved"));
      void queryClient.invalidateQueries({ queryKey: ["company"] });
      void refreshUser();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const uploadLogo = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return apiUpload<Company>("/company/logo", fd);
    },
    onSuccess: () => {
      toast.success(t("company.logoSaved"));
      void queryClient.invalidateQueries({ queryKey: ["company"] });
      void refreshUser();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;
  const readOnly = !can("company.update");

  return (
    <>
      <PageHeader title={t("company.title")} subtitle={t("company.subtitle")} />
      <PageTabs
        value={tab}
        onChange={setTab}
        label={t("company.title")}
        options={[
          { value: "profile", label: t("company.profile") },
          { value: "branches", label: t("company.branches"), count: branches.data?.length },
        ]}
      />
      <TabPanel className="p-5">
        {tab === "profile" ? (
          company.isLoading || !company.data ? (
            <TableSkeleton rows={4} columns={2} />
          ) : (
            <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="flex flex-col gap-5" noValidate>
              <div className="flex flex-wrap items-center gap-4">
                {company.data.logoUrl ? <img src={company.data.logoUrl} alt="" className="h-16 w-auto rounded-md border border-ink-200 bg-white p-1" /> : <img src="/brand/logo-full.png" alt="" className="h-20 w-auto rounded-md bg-white p-1" />}
                {!readOnly ? (
                  <>
                    <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={(e) => e.target.files?.[0] && uploadLogo.mutate(e.target.files[0])} />
                    <Button variant="secondary" size="sm" icon={<Upload className="size-4" aria-hidden />} loading={uploadLogo.isPending} onClick={() => fileRef.current?.click()}>
                      {t("company.uploadLogo")}
                    </Button>
                  </>
                ) : null}
              </div>
              <FormSection title={t("company.identity")}>
                <Input label={t("company.name")} required disabled={readOnly} error={errors.name?.message} {...form.register("name")} />
                <Input label={t("company.legalName")} disabled={readOnly} {...form.register("legalName")} />
                <Input label={t("company.code")} hint={t("company.codeHint")} disabled={readOnly} error={errors.code ? t("company.codeInvalid") : undefined} {...form.register("code")} />
                <Select label={t("company.currency")} disabled={readOnly} {...form.register("currency")}>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
                <Input label={t("company.timezone")} disabled={readOnly} {...form.register("timezone")} />
              </FormSection>
              <FormSection title={t("company.contact")}>
                <Input label={t("common.address")} disabled={readOnly} {...form.register("address")} />
                <Input label={t("common.city")} disabled={readOnly} {...form.register("city")} />
                <Input label={t("common.country")} disabled={readOnly} {...form.register("country")} />
                <Input label={t("common.phone")} disabled={readOnly} error={errors.phone ? t("common.invalidPhone") : undefined} {...form.register("phone")} />
                <Input label={t("auth.email")} type="email" disabled={readOnly} error={errors.email ? t("common.invalidEmail") : undefined} {...form.register("email")} />
                <Input label={t("company.website")} disabled={readOnly} {...form.register("website")} />
              </FormSection>
              <FormSection title={t("company.legal")} columns={3}>
                <Input label={t("company.taxNumber")} disabled={readOnly} {...form.register("taxNumber")} />
                <Input label={t("company.registrationNumber")} disabled={readOnly} {...form.register("registrationNumber")} />
                <Input label={t("company.licenseNumber")} disabled={readOnly} {...form.register("licenseNumber")} />
              </FormSection>
              {!readOnly ? (
                <div className="flex justify-end">
                  <Button type="submit" loading={save.isPending}>
                    {t("common.save")}
                  </Button>
                </div>
              ) : null}
            </form>
          )
        ) : (
          <>
            {can("company.manage") ? (
              <div className="mb-4 flex justify-end">
                <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setBranchModal("new")}>
                  {t("company.newBranch")}
                </Button>
              </div>
            ) : null}
            {branches.isLoading ? (
              <TableSkeleton />
            ) : (branches.data ?? []).length === 0 ? (
              <EmptyState title={t("company.noBranches")} />
            ) : (
              <TableShell>
                <thead>
                  <tr>
                    <Th>{t("common.code")}</Th>
                    <Th>{t("common.name")}</Th>
                    <Th>{t("common.city")}</Th>
                    <Th>{t("common.phone")}</Th>
                    <Th>{t("common.status")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {(branches.data ?? []).map((b) => (
                    <Tr key={b.id} onClick={can("company.manage") ? () => setBranchModal(b) : undefined}>
                      <Td className="font-mono text-xs">{b.code}</Td>
                      <Td>
                        <span className="text-ink-900 font-semibold">{b.name}</span>
                        {b.isMain ? <span className="text-brand-700 ms-2 text-xs font-semibold">{t("company.main")}</span> : null}
                      </Td>
                      <Td>{b.city ?? "—"}</Td>
                      <Td>{b.phone ?? "—"}</Td>
                      <Td>
                        <StatusBadge status={b.status} />
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </>
        )}
      </TabPanel>

      {branchModal ? (
        <BranchModal
          branch={branchModal === "new" ? null : branchModal}
          onClose={() => setBranchModal(null)}
          onSaved={() => {
            setBranchModal(null);
            void queryClient.invalidateQueries({ queryKey: ["branches"] });
          }}
        />
      ) : null}
    </>
  );
}

function BranchModal({ branch, onClose, onSaved }: { branch: Branch | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<BranchValues>({
    resolver: zodResolver(branchFormSchema),
    defaultValues: branch
      ? { code: branch.code, name: branch.name, address: branch.address ?? undefined, city: branch.city ?? undefined, phone: branch.phone ?? undefined, email: branch.email ?? undefined, isMain: branch.isMain, status: branch.status as "ACTIVE" | "INACTIVE" }
      : { isMain: false },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== "" && v !== undefined));
      if (branch) await api(`/branches/${branch.id}`, { method: "PATCH", body });
      else await api("/branches", { method: "POST", body });
      toast.success(t("company.branchSaved"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;
  return (
    <Modal
      open
      title={branch ? t("company.editBranch") : t("company.newBranch")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="branch-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="branch-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {formError ? (
          <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700 sm:col-span-2" role="alert">
            {formError}
          </p>
        ) : null}
        <Input label={t("common.code")} required error={errors.code ? t("common.required") : undefined} {...form.register("code")} />
        <Input label={t("common.name")} required error={errors.name ? t("common.required") : undefined} {...form.register("name")} />
        <Input label={t("common.address")} wrapperClassName="sm:col-span-2" {...form.register("address")} />
        <Input label={t("common.city")} {...form.register("city")} />
        <Input label={t("common.phone")} error={errors.phone ? t("common.invalidPhone") : undefined} {...form.register("phone")} />
        <Input label={t("auth.email")} type="email" error={errors.email ? t("common.invalidEmail") : undefined} {...form.register("email")} />
        {branch ? (
          <Select label={t("common.status")} {...form.register("status")}>
            <option value="ACTIVE">{t("status.ACTIVE")}</option>
            <option value="INACTIVE">{t("status.INACTIVE")}</option>
          </Select>
        ) : null}
        <div className="sm:col-span-2">
          <Checkbox label={t("company.isMain")} {...form.register("isMain")} />
        </div>
      </form>
    </Modal>
  );
}
