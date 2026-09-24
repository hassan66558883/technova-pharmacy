import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { api } from "@/services/api";

/** La cloche : le nombre d'alertes non lues, rafraîchi toutes les minutes. */
export function NotificationsBell() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: () => api<{ unread: number }>("/notifications/unread-count"),
    refetchInterval: 60_000,
  });
  const unread = data?.unread ?? 0;
  return (
    <Link
      to="/notifications"
      onClick={() => void queryClient.invalidateQueries({ queryKey: ["notifications"] })}
      className="text-ink-600 hover:bg-ink-100 hover:text-ink-900 relative grid size-10 place-items-center rounded-full transition-colors"
      aria-label={t("nav.notifications")}
      title={t("nav.notifications")}
    >
      <Bell className="size-5" aria-hidden />
      {unread > 0 ? (
        <span className="tabular absolute -top-0.5 -end-0.5 min-w-[1.125rem] rounded-full bg-bad-500 px-1 text-center text-[10px] font-bold leading-[1.125rem] text-white ring-2 ring-surface">
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  );
}
