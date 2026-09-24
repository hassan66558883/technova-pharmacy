import { zodResolver } from "@hookform/resolvers/zod";
import { SUPPORT_TICKET_CATEGORIES, SUPPORT_TICKET_PRIORITIES, createSupportTicketSchema, type CreateSupportTicketInput } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, MessageCircle, Phone, Plus, Send } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime } from "@/utils/format";

interface Ticket {
  id: string;
  number: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

interface TicketThread extends Ticket {
  messages: Array<{ id: string; authorType: string; authorName: string | null; body: string; createdAt: string }>;
}

/** Le support TECHNOVA : ses coordonnées, et les tickets de la pharmacie avec leurs échanges. */
export function SupportPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const contact = useQuery({ queryKey: ["support", "contact"], queryFn: () => api<Record<string, string>>("/account/support/contact") });
  const tickets = useQuery({ queryKey: ["support", "tickets"], queryFn: () => apiList<Ticket>("/account/support/tickets?pageSize=50"), enabled: can("support.view") });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t("support.title")}
        subtitle={t("support.subtitle")}
        actions={can("support.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("support.newTicket")}</Button> : null}
      />

      <SectionCard title={t("support.contact")} bodyClassName="grid gap-4 p-5 sm:grid-cols-3">
        {contact.data?.["support.email"] ? (
          <a href={`mailto:${contact.data["support.email"]}`} className="text-ink-700 hover:text-brand-700 flex items-center gap-2 text-sm"><Mail className="text-brand-600 size-4" aria-hidden />{contact.data["support.email"]}</a>
        ) : null}
        {contact.data?.["support.phone"] ? (
          <a href={`tel:${contact.data["support.phone"]}`} className="text-ink-700 hover:text-brand-700 flex items-center gap-2 text-sm"><Phone className="text-brand-600 size-4" aria-hidden />{contact.data["support.phone"]}</a>
        ) : null}
        {contact.data?.["support.whatsapp"] ? (
          <a href={`https://wa.me/${contact.data["support.whatsapp"].replace(/\D/g, "")}`} target="_blank" rel="noreferrer" className="text-ink-700 hover:text-brand-700 flex items-center gap-2 text-sm"><MessageCircle className="text-brand-600 size-4" aria-hidden />WhatsApp</a>
        ) : null}
        {contact.data?.["support.hours"] ? <p className="text-ink-500 text-sm sm:col-span-3">{t("support.hours", { hours: contact.data["support.hours"] })}</p> : null}
      </SectionCard>

      {can("support.view") ? (
        <SectionCard title={t("support.tickets")}>
          {tickets.isLoading ? (
            <TableSkeleton />
          ) : (tickets.data?.data ?? []).length === 0 ? (
            <EmptyState title={t("support.noTickets")} description={t("support.noTicketsHelp")} />
          ) : (
            <TableShell>
              <thead>
                <tr>
                  <Th>{t("support.number")}</Th>
                  <Th>{t("support.subject")}</Th>
                  <Th>{t("support.priority")}</Th>
                  <Th>{t("common.status")}</Th>
                  <Th>{t("support.updatedAt")}</Th>
                </tr>
              </thead>
              <tbody>
                {(tickets.data?.data ?? []).map((ticket) => (
                  <Tr key={ticket.id} onClick={() => setOpenId(ticket.id)}>
                    <Td className="font-semibold">{ticket.number}</Td>
                    <Td>{ticket.subject}</Td>
                    <Td>{t(`support.priorities.${ticket.priority}`)}</Td>
                    <Td><StatusBadge status={ticket.status} label={t(`support.statuses.${ticket.status}`)} /></Td>
                    <Td>{formatDateTime(ticket.updatedAt)}</Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </SectionCard>
      ) : null}

      {creating ? <NewTicketModal onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpenId(id); }} /> : null}
      {openId ? <TicketModal id={openId} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}

function NewTicketModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { register, handleSubmit, formState } = useForm<CreateSupportTicketInput>({ resolver: zodResolver(createSupportTicketSchema) as never, defaultValues: { category: "TECHNICAL", priority: "NORMAL" } });
  const create = useMutation({
    mutationFn: (values: CreateSupportTicketInput) => api<TicketThread>("/account/support/tickets", { method: "POST", body: values }),
    onSuccess: async (ticket) => {
      toast.success(t("support.created", { number: ticket.number }));
      await queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
      onCreated(ticket.id);
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  return (
    <Modal
      open
      title={t("support.newTicket")}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} onClick={handleSubmit((v) => create.mutate(v))}>{t("support.send")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Input label={t("support.subject")} required {...register("subject")} error={formState.errors.subject?.message} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label={t("support.category")} {...register("category")}>
            {SUPPORT_TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{t(`support.categories.${c}`)}</option>)}
          </Select>
          <Select label={t("support.priority")} {...register("priority")}>
            {SUPPORT_TICKET_PRIORITIES.map((p) => <option key={p} value={p}>{t(`support.priorities.${p}`)}</option>)}
          </Select>
        </div>
        <Textarea label={t("support.message")} rows={6} required {...register("body")} error={formState.errors.body?.message} />
      </div>
    </Modal>
  );
}

function TicketModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [reply, setReply] = useState("");
  const thread = useQuery({ queryKey: ["support", "ticket", id], queryFn: () => api<TicketThread>(`/account/support/tickets/${id}`) });
  const send = useMutation({
    mutationFn: () => api<TicketThread>(`/account/support/tickets/${id}/messages`, { method: "POST", body: { body: reply } }),
    onSuccess: async (data) => {
      setReply("");
      queryClient.setQueryData(["support", "ticket", id], data);
      await queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const ticket = thread.data;
  return (
    <Modal open size="lg" title={ticket ? `${ticket.number} — ${ticket.subject}` : t("common.loading")} onClose={onClose}>
      {!ticket ? (
        <TableSkeleton rows={3} columns={1} />
      ) : (
        <div className="flex flex-col gap-4">
          <StatusBadge status={ticket.status} label={t(`support.statuses.${ticket.status}`)} />
          <ol className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto">
            {ticket.messages.map((m) => (
              <li key={m.id} className={`rounded-lg p-3 text-sm ${m.authorType === "TENANT" ? "bg-ink-50 ms-8" : "bg-brand-50 me-8"}`}>
                <p className="text-ink-500 text-xs font-semibold">{m.authorName ?? t("support.technovaSupport")} · {formatDateTime(m.createdAt)}</p>
                <p className="text-ink-800 mt-1 whitespace-pre-line">{m.body}</p>
              </li>
            ))}
          </ol>
          {ticket.status !== "CLOSED" && can("support.create") ? (
            <div className="flex items-end gap-2">
              <Textarea label={t("support.reply")} rows={3} value={reply} onChange={(e) => setReply(e.target.value)} wrapperClassName="flex-1" />
              <Button icon={<Send className="size-4" aria-hidden />} disabled={reply.trim().length < 3} loading={send.isPending} onClick={() => send.mutate()}>{t("support.send")}</Button>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
