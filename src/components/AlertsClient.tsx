"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Copy,
  MessageCircle,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  addMonthsToYearMonth,
  daysUntilCardDue,
  formatBRL,
  formatDateBR,
  formatMonthISO,
  formatMonthLabelPT,
  getCurrentMonthISO,
  getTodayISO,
} from "@/lib/finance";
import {
  buildWhatsAppChargeMessage,
  buildWhatsAppUrl,
  type BillingAlertItem,
  type PersonBillingSummary,
} from "@/lib/whatsapp";
import type { Profile, TransactionWithRelations } from "@/types/database";

export function AlertsClient({ initialProfile }: { initialProfile: Profile | null }) {
  const [selectedMonth, setSelectedMonth] = useState(() => getCurrentMonthISO());
  const [transactions, setTransactions] = useState<TransactionWithRelations[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedPersonId, setCopiedPersonId] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const pixKey = initialProfile?.pix_key ?? "";

  const loadData = useCallback(async (monthISO: string) => {
    setLoading(true);
    const supabase = createClient();
    const { data } = await supabase
      .from("transactions")
      .select(
        "*, card:cards(id, name, due_day, closing_days_before, is_credit), person:people(id, name, whatsapp_phone, alert_days_before, is_self)"
      )
      .eq("due_month", monthISO)
      .order("purchase_date", { ascending: true });

    setTransactions((data ?? []) as TransactionWithRelations[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadData(selectedMonth);
  }, [selectedMonth, loadData]);

  function shiftMonth(offset: number) {
    const [y, m] = selectedMonth.split("-").map(Number);
    const next = addMonthsToYearMonth(y, m, offset);
    setSelectedMonth(formatMonthISO(next.year, next.month));
  }

  const todayISO = getTodayISO();

  // Agrupa valores pendentes por "dono do valor" (terceiros que precisam reembolsar)
  const personAlerts = useMemo(() => {
    const grouped = new Map<
      string,
      PersonBillingSummary & { alertDaysBefore: number; txIds: string[] }
    >();

    for (const tx of transactions) {
      if (tx.reimbursement_status !== "pending") continue;
      if (!tx.person || tx.person.is_self) continue;

      const dueDay = tx.card?.due_day ?? 10;
      const { dueDateISO, daysRemaining } = daysUntilCardDue(
        tx.due_month,
        dueDay,
        todayISO
      );

      const existing = grouped.get(tx.person.id) ?? {
        personId: tx.person.id,
        personName: tx.person.name,
        whatsappPhone: tx.person.whatsapp_phone ?? "",
        dueMonthISO: selectedMonth,
        earliestDueDateISO: dueDateISO,
        minDaysRemaining: daysRemaining,
        totalPending: 0,
        items: [] as BillingAlertItem[],
        alertDaysBefore: tx.person.alert_days_before ?? 3,
        txIds: [] as string[],
      };

      if (daysRemaining < existing.minDaysRemaining) {
        existing.minDaysRemaining = daysRemaining;
        existing.earliestDueDateISO = dueDateISO;
      }

      existing.totalPending = Number((existing.totalPending + Number(tx.amount)).toFixed(2));
      existing.txIds.push(tx.id);
      existing.items.push({
        description: tx.description,
        amount: Number(tx.amount),
        installment_label: tx.installment_label,
        purchase_date: tx.purchase_date,
        card_name: tx.card?.name ?? "Cartão",
        due_date_iso: dueDateISO,
      });

      grouped.set(tx.person.id, existing);
    }

    return Array.from(grouped.values()).sort(
      (a, b) => a.minDaysRemaining - b.minDaysRemaining
    );
  }, [transactions, selectedMonth, todayISO]);

  // Seus próprios vencimentos por cartão (faturas que você precisa pagar ao banco)
  const myCardDues = useMemo(() => {
    const map = new Map<
      string,
      {
        cardName: string;
        dueDateISO: string;
        daysRemaining: number;
        totalInvoice: number;
        ownPart: number;
        othersPending: number;
      }
    >();

    for (const tx of transactions) {
      if (!tx.card?.is_credit) continue;
      const dueDay = tx.card.due_day;
      const { dueDateISO, daysRemaining } = daysUntilCardDue(
        tx.due_month,
        dueDay,
        todayISO
      );
      const entry = map.get(tx.card.id) ?? {
        cardName: tx.card.name,
        dueDateISO,
        daysRemaining,
        totalInvoice: 0,
        ownPart: 0,
        othersPending: 0,
      };
      const val = Number(tx.amount);
      entry.totalInvoice += val;
      if (tx.reimbursement_status === "own" || tx.person?.is_self) {
        entry.ownPart += val;
      } else if (tx.reimbursement_status === "pending") {
        entry.othersPending += val;
      }
      map.set(tx.card.id, entry);
    }

    return Array.from(map.values()).sort((a, b) => a.daysRemaining - b.daysRemaining);
  }, [transactions, todayISO]);

  async function handleCopy(summary: PersonBillingSummary) {
    const msg = buildWhatsAppChargeMessage(summary, pixKey);
    await navigator.clipboard.writeText(msg);
    setCopiedPersonId(summary.personId);
    setTimeout(() => setCopiedPersonId(null), 2500);
  }

  async function handleMarkAllPaid(personId: string, txIds: string[]) {
    if (!confirm("Marcar todos os lançamentos pendentes dessa pessoa neste mês como pagos?")) {
      return;
    }
    setMarkingId(personId);
    const supabase = createClient();
    const { error } = await supabase
      .from("transactions")
      .update({
        reimbursement_status: "paid",
        paid_at: new Date().toISOString(),
      })
      .in("id", txIds);

    if (!error) {
      setTransactions((prev) =>
        prev.map((tx) =>
          txIds.includes(tx.id) ? { ...tx, reimbursement_status: "paid" } : tx
        )
      );
    }
    setMarkingId(null);
  }

  function renderUrgencyBadge(days: number, alertThreshold: number) {
    if (days < 0) {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/30">
          <AlertTriangle className="w-3 h-3" /> Vencido há {Math.abs(days)}d
        </span>
      );
    }
    if (days === 0) {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/30">
          <BellRing className="w-3 h-3" /> Vence hoje
        </span>
      );
    }
    if (days <= alertThreshold) {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
          <BellRing className="w-3 h-3" /> Vence em {days}d
        </span>
      );
    }
    return (
      <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
        Vence em {days}d
      </span>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-zinc-100">
            Alertas de Vencimento por Responsável
          </h1>
          <p className="text-xs text-zinc-400">
            Valores pendentes separados por quem vai pagar, com cobrança pronta pro WhatsApp
          </p>
        </div>

        <div className="inline-flex items-center rounded-xl border border-zinc-800 bg-zinc-900 p-1">
          <button
            onClick={() => shiftMonth(-1)}
            className="p-2 rounded-lg hover:bg-zinc-800 text-zinc-300 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="px-3 text-xs font-medium text-zinc-200">
            {formatMonthLabelPT(selectedMonth)}
          </span>
          <button
            onClick={() => shiftMonth(1)}
            className="p-2 rounded-lg hover:bg-zinc-800 text-zinc-300 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Cobranças pendentes por responsável */}
      {loading ? (
        <div className="py-10 text-center text-xs text-zinc-500">Carregando alertas...</div>
      ) : personAlerts.length === 0 ? (
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-8 text-center space-y-1">
          <div className="text-sm font-medium text-emerald-400">
            Tudo quitado em {formatMonthLabelPT(selectedMonth)}!
          </div>
          <p className="text-xs text-zinc-500">
            Nenhum valor pendente de terceiros para cobrar neste mês.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {personAlerts.map((summary) => {
            const msg = buildWhatsAppChargeMessage(summary, pixKey);
            const waUrl = buildWhatsAppUrl(summary.whatsappPhone, msg);
            const isCopied = copiedPersonId === summary.personId;

            return (
              <div
                key={summary.personId}
                className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-base font-semibold text-zinc-100">
                          {summary.personName}
                        </h2>
                        {renderUrgencyBadge(
                          summary.minDaysRemaining,
                          summary.alertDaysBefore
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Próximo vencimento: {formatDateBR(summary.earliestDueDateISO)} •{" "}
                        {summary.items.length}{" "}
                        {summary.items.length === 1 ? "item" : "itens"}
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-zinc-400">A pagar</div>
                      <div className="text-lg font-bold text-amber-400 tabular-nums">
                        {formatBRL(summary.totalPending)}
                      </div>
                    </div>
                  </div>

                  {/* Itens */}
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800/80 divide-y divide-zinc-800/60 max-h-52 overflow-y-auto">
                    {summary.items.map((item, idx) => (
                      <div
                        key={idx}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="text-zinc-200 font-medium truncate">
                            {item.description}
                            {item.installment_label !== "Única" && (
                              <span className="ml-1.5 text-zinc-400 font-mono">
                                ({item.installment_label})
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            {item.card_name} • vence {formatDateBR(item.due_date_iso)}
                          </div>
                        </div>
                        <span className="font-semibold text-zinc-100 tabular-nums shrink-0">
                          {formatBRL(item.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Ações */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-800">
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold px-3 py-2 text-xs transition"
                  >
                    <MessageCircle className="w-4 h-4" />
                    Cobrar no WhatsApp
                  </a>
                  <button
                    onClick={() => handleCopy(summary)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-3 py-2 text-xs font-medium transition cursor-pointer"
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" /> Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" /> Copiar
                      </>
                    )}
                  </button>
                  <button
                    onClick={() => handleMarkAllPaid(summary.personId, summary.txIds)}
                    disabled={markingId === summary.personId}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 px-3 py-2 text-xs font-medium transition cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    Quitar tudo
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Calendário de vencimento dos seus próprios cartões */}
      <section className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-semibold text-zinc-200">
          Vencimento das suas faturas (Cartões)
        </h2>
        {myCardDues.length === 0 ? (
          <p className="text-xs text-zinc-500">Nenhuma fatura de crédito neste mês.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {myCardDues.map((c) => (
              <div
                key={c.cardName}
                className="rounded-xl bg-zinc-950 border border-zinc-800 p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-zinc-100">{c.cardName}</span>
                  {renderUrgencyBadge(c.daysRemaining, 3)}
                </div>
                <div className="text-xs text-zinc-400">
                  Vence em {formatDateBR(c.dueDateISO)}
                </div>
                <div className="pt-1 border-t border-zinc-800/80 space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Fatura total:</span>
                    <span className="font-semibold text-zinc-100 tabular-nums">
                      {formatBRL(c.totalInvoice)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Sua parte:</span>
                    <span className="text-sky-400 tabular-nums">{formatBRL(c.ownPart)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Falta receber:</span>
                    <span className="text-amber-400 tabular-nums">
                      {formatBRL(c.othersPending)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
