import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { StatCard, TableSkeleton } from "@/components/ui/Cards";
import { Input } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, todayIso } from "@/utils/format";
import type { PortalStatement } from "./types";

/**
 * L'état de compte, imprimable (`.paper`).
 *
 * Trois blocs et une ligne de solde : ce qui a été facturé, ce qui a été
 * avoirisé, ce qui a été payé. Le solde affiché en bas n'est pas la somme de la
 * fenêtre choisie mais le solde réel du compte — celui qui décide si la
 * prochaine commande passe.
 */

const firstOfYear = (): string => `${new Date().getFullYear()}-01-01`;

export function PortalStatementPage() {
  const { t, i18n } = useTranslation();
  const [from, setFrom] = useState(firstOfYear());
  const [to, setTo] = useState(todayIso());

  const statement = useQuery({
    queryKey: ["portal", "statement", from, to],
    queryFn: () => api<PortalStatement>("/portail/releve", { query: { from: from || undefined, to: to || undefined } }),
    retry: false,
  });

  if (statement.isLoading) return <TableSkeleton rows={6} columns={4} />;
  if (statement.isError || !statement.data) return <ErrorNotice message={apiErrorMessage(statement.error, t)} />;

  const s = statement.data;
  const currency = s.customer.currency;

  return (
    <div className="flex flex-col gap-5">
      <div className="print:hidden">
        <PageHeader
          title={t("portal.statement.title")}
          subtitle={t("portal.statement.subtitle")}
          breadcrumbs={false}
          actions={
            <div className="flex flex-wrap items-end gap-2">
              <Input type="date" label={t("common.from")} value={from} onChange={(event) => setFrom(event.target.value)} wrapperClassName="w-40" />
              <Input type="date" label={t("common.to")} value={to} onChange={(event) => setTo(event.target.value)} wrapperClassName="w-40" />
              <Button icon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>
                {t("portal.statement.print")}
              </Button>
            </div>
          }
        />
        <div className="grid gap-3 sm:grid-cols-4">
          <StatCard label={t("portal.statement.invoiced")} value={formatMoney(s.totals.invoiced, currency)} />
          <StatCard label={t("portal.statement.credited")} value={formatMoney(s.totals.credited, currency)} />
          <StatCard label={t("portal.statement.paid")} value={formatMoney(s.totals.paid, currency)} tone="success" />
          <StatCard label={t("portal.statement.balance")} value={formatMoney(s.totals.balance, currency)} tone={Number(s.totals.overdue) > 0 ? "critical" : "default"} caption={t("portal.home.overdueCaption", { value: formatMoney(s.totals.overdue, currency) })} />
        </div>
      </div>

      <div className="paper border-ink-200 rounded-xl border bg-white p-6 text-black print:border-0 print:p-0" dir={i18n.dir()}>
        <header className="mb-5 flex flex-wrap items-start justify-between gap-4 border-b border-black/15 pb-4">
          <div>
            <h1 className="text-lg font-bold">{t("portal.statement.paperTitle")}</h1>
            <p className="text-sm">{s.customer.name}</p>
            <p className="font-mono text-xs text-black/60">{s.customer.code}</p>
          </div>
          <div className="text-end text-xs">
            <p>{t("portal.statement.period", { from: s.period.from ? formatDate(s.period.from) : "—", to: s.period.to ? formatDate(s.period.to) : "—" })}</p>
            <p className="text-black/60">{t("portal.statement.printedAt", { date: formatDateTime(new Date()) })}</p>
          </div>
        </header>

        <Block title={t("portal.statement.invoices")}>
          {s.invoices.length === 0 ? (
            <Empty label={t("portal.statement.none")} />
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/20 text-start">
                  <Th>{t("portal.common.number")}</Th>
                  <Th>{t("portal.invoices.issueDate")}</Th>
                  <Th>{t("portal.invoices.dueDate")}</Th>
                  <Th>{t("common.status")}</Th>
                  <Th end>{t("portal.common.total")}</Th>
                  <Th end>{t("portal.invoices.balance")}</Th>
                </tr>
              </thead>
              <tbody>
                {s.invoices.map((invoice) => (
                  <tr key={invoice.id} className="border-b border-black/10">
                    <Cell>
                      <Link to={`/portail/factures/${invoice.id}`} className="font-semibold underline print:no-underline">
                        {invoice.number}
                      </Link>
                    </Cell>
                    <Cell>{formatDate(invoice.issueDate)}</Cell>
                    <Cell>{formatDate(invoice.dueDate)}</Cell>
                    <Cell>
                      <span className="print:hidden">
                        <StatusBadge status={invoice.status} />
                      </span>
                      <span className="hidden print:inline">{t(`status.${invoice.status}`, { defaultValue: invoice.status })}</span>
                    </Cell>
                    <Cell end>{formatMoney(invoice.total, invoice.currency)}</Cell>
                    <Cell end bold>
                      {formatMoney(invoice.balance, invoice.currency)}
                    </Cell>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Block>

        <Block title={t("portal.statement.creditNotes")}>
          {s.creditNotes.length === 0 ? (
            <Empty label={t("portal.statement.none")} />
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/20">
                  <Th>{t("portal.common.number")}</Th>
                  <Th>{t("common.date")}</Th>
                  <Th>{t("portal.statement.reason")}</Th>
                  <Th end>{t("portal.common.total")}</Th>
                </tr>
              </thead>
              <tbody>
                {s.creditNotes.map((note) => (
                  <tr key={note.id} className="border-b border-black/10">
                    <Cell>{note.number}</Cell>
                    <Cell>{formatDate(note.issueDate)}</Cell>
                    <Cell>{note.reason}</Cell>
                    <Cell end bold>
                      {formatMoney(note.total, note.currency)}
                    </Cell>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Block>

        <Block title={t("portal.statement.payments")}>
          {s.payments.length === 0 ? (
            <Empty label={t("portal.statement.none")} />
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/20">
                  <Th>{t("portal.common.number")}</Th>
                  <Th>{t("common.date")}</Th>
                  <Th>{t("portal.statement.method")}</Th>
                  <Th>{t("portal.statement.reference")}</Th>
                  <Th end>{t("portal.statement.amount")}</Th>
                </tr>
              </thead>
              <tbody>
                {s.payments.map((payment) => (
                  <tr key={payment.id} className="border-b border-black/10">
                    <Cell>{payment.number}</Cell>
                    <Cell>{formatDate(payment.paidAt)}</Cell>
                    <Cell>{payment.method}</Cell>
                    <Cell>{payment.reference ?? "—"}</Cell>
                    <Cell end bold>
                      {formatMoney(payment.amount, payment.currency)}
                    </Cell>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Block>

        <dl className="ms-auto mt-6 flex max-w-xs flex-col gap-1 text-sm">
          <Row label={t("portal.statement.invoiced")} value={formatMoney(s.totals.invoiced, currency)} />
          <Row label={t("portal.statement.credited")} value={`−${formatMoney(s.totals.credited, currency)}`} />
          <Row label={t("portal.statement.paid")} value={`−${formatMoney(s.totals.paid, currency)}`} />
          <div className="flex justify-between border-t border-black/30 pt-1 text-base font-bold">
            <dt>{t("portal.statement.balance")}</dt>
            <dd className="tabular">{formatMoney(s.totals.balance, currency)}</dd>
          </div>
          {Number(s.totals.overdue) > 0 ? (
            <div className="flex justify-between text-xs font-semibold text-red-700">
              <dt>{t("portal.statement.overdue")}</dt>
              <dd className="tabular">{formatMoney(s.totals.overdue, currency)}</dd>
            </div>
          ) : null}
        </dl>
      </div>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-5 break-inside-avoid">
      <h2 className="mb-2 text-[11px] font-bold tracking-wider uppercase text-black/60">{title}</h2>
      {children}
    </section>
  );
}

function Th({ children, end = false }: { children: React.ReactNode; end?: boolean }) {
  return <th scope="col" className={`py-1.5 text-[10px] font-bold tracking-wide uppercase ${end ? "text-end" : "text-start"}`}>{children}</th>;
}

function Cell({ children, end = false, bold = false }: { children: React.ReactNode; end?: boolean; bold?: boolean }) {
  return <td className={`py-1.5 align-top ${end ? "tabular text-end" : "text-start"} ${bold ? "font-semibold" : ""}`}>{children}</td>;
}

function Empty({ label }: { label: string }) {
  return <p className="py-2 text-xs text-black/50">{label}</p>;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-black/60">{label}</dt>
      <dd className="tabular">{value}</dd>
    </div>
  );
}
