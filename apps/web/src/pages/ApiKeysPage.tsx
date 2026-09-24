import { PERMISSION_CATALOGUE, PERMISSION_MODULES, isApiKeyScope } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime } from "@/utils/format";

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  status: "ACTIVE" | "EXPIRED" | "REVOKED";
}

/** Clés d'API des intégrations : en lecture seule, dans les portées choisies, révocables. */
export function ApiKeysPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<(ApiKeyRow & { key: string }) | null>(null);
  const [revoking, setRevoking] = useState<ApiKeyRow | null>(null);
  const keys = useQuery({ queryKey: ["api-keys"], queryFn: () => api<ApiKeyRow[]>("/cles-api") });
  const revoke = useMutation({
    mutationFn: (id: string) => api<ApiKeyRow>(`/cles-api/${id}`, { method: "DELETE" }),
    onSuccess: (row) => {
      toast.success(t("apiKeys.revoked", { name: row.name }));
      setRevoking(null);
      void queryClient.invalidateQueries({ queryKey: ["api-keys"] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, t)),
  });
  const rows = keys.data ?? [];
  return (
    <>
      <PageHeader title={t("apiKeys.title")} subtitle={t("apiKeys.subtitle")} actions={can("api_keys.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("apiKeys.new")}</Button> : null} />
      {keys.error ? (
        <ErrorNotice message={apiErrorMessage(keys.error, t)} />
      ) : keys.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState icon={<KeyRound className="size-8" aria-hidden />} title={t("apiKeys.empty")} description={t("apiKeys.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="56rem">
          <thead><tr><Th>{t("apiKeys.name")}</Th><Th>{t("apiKeys.scopes")}</Th><Th>{t("apiKeys.lastUsed")}</Th><Th>{t("apiKeys.expiresAt")}</Th><Th>{t("common.status")}</Th><Th /></tr></thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id}>
                <Td><span className="text-ink-900 font-semibold">{row.name}</span><span className="text-ink-500 block font-mono text-xs">{row.prefix}_…</span></Td>
                <Td className="text-xs"><div className="flex max-w-md flex-wrap gap-1">{row.scopes.map((s) => <Badge key={s}>{s}</Badge>)}</div></Td>
                <Td className="tabular text-xs">{row.lastUsedAt ? `${formatDateTime(row.lastUsedAt)}${row.lastUsedIp ? ` · ${row.lastUsedIp}` : ""}` : t("apiKeys.never")}</Td>
                <Td className="tabular text-xs">{row.expiresAt ? formatDate(row.expiresAt) : t("apiKeys.noExpiry")}</Td>
                <Td><StatusBadge status={row.status} label={t(`apiKeys.status.${row.status}`)} /></Td>
                <Td align="end">{can("api_keys.delete") && row.status === "ACTIVE" ? <IconButton label={t("apiKeys.revoke")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setRevoking(row)} /> : null}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {creating ? <CreateKeyModal onClose={() => setCreating(false)} onCreated={(row) => { setCreating(false); setCreated(row); }} /> : null}
      {created ? (
        <Modal open title={t("apiKeys.createdTitle", { name: created.name })} onClose={() => setCreated(null)} footer={<Button onClick={() => setCreated(null)}>{t("apiKeys.saved")}</Button>}>
          <div className="flex flex-col gap-3 text-sm">
            <p className="bg-warn-50 text-warn-700 rounded-lg px-3 py-2 font-medium">{t("apiKeys.showOnce")}</p>
            <div className="bg-ink-50 flex items-center gap-2 rounded-lg p-3">
              <code className="flex-1 font-mono text-xs break-all select-all">{created.key}</code>
              <IconButton label={t("apiKeys.copy")} icon={<Copy className="size-4" aria-hidden />} onClick={() => void navigator.clipboard.writeText(created.key).then(() => toast.success(t("apiKeys.copied")))} />
            </div>
            <p className="text-ink-600">{t("apiKeys.usage")}</p>
            <code className="bg-ink-50 rounded-lg p-2 font-mono text-xs">X-API-Key: {created.prefix}_…</code>
          </div>
        </Modal>
      ) : null}
      <ConfirmDialog open={revoking !== null} title={t("apiKeys.revokeTitle")} message={t("apiKeys.revokeMessage", { name: revoking?.name ?? "" })} confirmLabel={t("apiKeys.revoke")} destructive loading={revoke.isPending} onConfirm={() => revoking && revoke.mutate(revoking.id)} onCancel={() => setRevoking(null)} />
    </>
  );
}

function CreateKeyModal({ onClose, onCreated }: { onClose: () => void; onCreated: (row: ApiKeyRow & { key: string }) => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [name, setName] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Seules les portées de lecture, et seulement celles que l'on détient soi-même.
  const groups = useMemo(() => {
    const grantable = PERMISSION_CATALOGUE.filter((p) => isApiKeyScope(p.key) && can(p.key));
    return PERMISSION_MODULES.map((m) => ({ module: m, permissions: grantable.filter((p) => p.module === m) })).filter((g) => g.permissions.length);
  }, [can]);
  const create = useMutation({
    mutationFn: () => api<ApiKeyRow & { key: string }>("/cles-api", { method: "POST", body: { name: name.trim(), scopes, expiresAt: expiresAt || null } }),
    onSuccess: onCreated,
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const toggle = (key: string, on: boolean) => setScopes((s) => (on ? [...s, key] : s.filter((x) => x !== key)));
  return (
    <Modal
      open
      size="lg"
      title={t("apiKeys.new")}
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={create.isPending} disabled={name.trim().length < 2 || scopes.length === 0} onClick={() => { setError(null); create.mutate(); }}>{t("common.create")}</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label={t("apiKeys.name")} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("apiKeys.namePlaceholder")} required />
          <Input type="date" label={t("apiKeys.expiresAt")} value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} hint={t("apiKeys.expiresHint")} />
        </div>
        <p className="text-ink-600 text-sm">{t("apiKeys.readOnlyHint")}</p>
        <div className="grid max-h-80 gap-3 overflow-y-auto sm:grid-cols-2">
          {groups.map((g) => (
            <div key={g.module} className="border-ink-200/70 rounded-xl border p-2">
              <p className="text-ink-900 mb-1 text-sm font-semibold">{t(`modules.${g.module}`)}</p>
              {g.permissions.map((p) => <Checkbox key={p.key} label={t(`actions.${p.action}`)} checked={scopes.includes(p.key)} onChange={(e) => toggle(p.key, e.target.checked)} />)}
            </div>
          ))}
        </div>
        {error ? <p className="text-bad-700 text-sm" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}
