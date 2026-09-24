import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, ShieldX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDebounced } from "@/components/common";
import { PageHeader } from "@/components/Layout";
import { Badge } from "@/components/ui/Badge";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input } from "@/components/ui/Field";
import { ErrorNotice } from "@/components/ui/Spinner";
import { Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime } from "@/utils/format";
import type { AuditPage as AuditPayload } from "@/types";

/** Le journal d'audit de la plateforme, avec la vérification de sa chaîne d'empreintes. */
export function AuditPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const q = useDebounced(search);
  const [page, setPage] = useState(1);
  const audit = useQuery({ queryKey: ["audit", q, page], queryFn: () => api<AuditPayload>("/platform/audit", { query: { q: q || undefined, page, pageSize: 50 } }) });
  const d = audit.data;
  return (
    <>
      <PageHeader
        title={t("audit.title")}
        subtitle={t("audit.subtitle")}
        actions={
          d ? (
            d.chain.intact ? (
              <Badge tone="success"><ShieldCheck className="size-3.5" aria-hidden />{t("audit.intact", { count: d.chain.checked })}</Badge>
            ) : (
              <Badge tone="danger"><ShieldX className="size-3.5" aria-hidden />{t("audit.broken", { id: d.chain.brokenAt ?? "?" })}</Badge>
            )
          ) : null
        }
      />
      <Toolbar>
        <Input label={t("audit.search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} wrapperClassName="w-80" />
      </Toolbar>
      {audit.error ? (
        <ErrorNotice message={apiErrorMessage(audit.error, t)} />
      ) : audit.isLoading || !d ? (
        <TableSkeleton columns={5} />
      ) : (
        <TableShell minWidth="60rem">
          <thead><tr><Th>{t("audit.date")}</Th><Th>{t("audit.action")}</Th><Th>{t("audit.summary")}</Th><Th>{t("audit.actor")}</Th><Th>{t("audit.ip")}</Th></tr></thead>
          <tbody>
            {d.items.map((row) => (
              <Tr key={row.id}>
                <Td className="tabular text-xs whitespace-nowrap">{formatDateTime(row.createdAt)}</Td>
                <Td><Badge>{row.action}</Badge><span className="text-ink-500 block text-xs">{row.module}</span></Td>
                <Td className="text-sm">{row.summary ?? "—"}</Td>
                <Td className="text-xs">{row.actorLabel ?? "—"}</Td>
                <Td className="font-mono text-xs">{row.ipAddress ?? "—"}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {d ? <Pagination page={d.page} pageSize={d.pageSize} total={d.total} totalPages={Math.max(1, Math.ceil(d.total / d.pageSize))} onPageChange={setPage} /> : null}
    </>
  );
}
