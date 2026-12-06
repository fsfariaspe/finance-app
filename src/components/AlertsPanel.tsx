"use client";

import { useState } from "react";
import { Bell, CheckCircle2, Copy, ExternalLink, MessageCircle } from "lucide-react";
import type { Profile, TransactionWithRelations } from "@/types/database";
import { daysUntilCardDue, formatBRL, formatDateBR, getTodayISO } from "@/lib/finance";
import {
  buildWhatsAppChargeMessage,
  buildWhatsAppUrl,
  type PersonBillingSummary,
} from "@/lib/whatsapp";

interface AlertsPanelProps {
  transactions: TransactionWithRelations[];
  dueMonthISO: string;
  profile: Profile | null;
  onMarkPersonPaid: (personId: string, transactionIds: string[]) => Promise<void>;
}

export function AlertsPanel({
  transactions,
  dueMonthISO,
  profile,
  onMarkPersonPaid,
}: AlertsPanelProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [payingPersonId, setPayingPersonId] = useState<string | null>(null);

  const todayISO = getTodayISO();

  // Agrupa todos os lançamentos PENDENTES (ou do próprio titular como informativo) por responsável
  const mapByPerson = new Map<
    string,
    {
      summary: PersonBillingSummary;
      isSelf: boolean;
      alertDaysBefore: number;
      txIds: string[];
    }
  >();

  for (const tx of transactions) {
    if (!tx.person || !tx.card) continue;
    if (tx.reimbursement_status === "paid") continue;

    const { dueDateISO, daysRemaining } = daysUntilCardDue(
      tx.due_month,
      tx.card.due_day,
      todayISO
    );

    const existing = mapByPerson.get(tx.person.id);
    const alertItem = {
      description: tx.description,
      amount: Number(tx.amount),
      installment_label: tx.installment_label,
      purchase_date: tx.purchase_date,
      card_name: tx.card.name,
      due_date_iso: dueDateISO,
    };

    if (!existing) {
      mapByPerson.set(tx.person.id, {
        isSelf: tx.person.is_self,
        alertDaysBefore: tx.person.alert_days_before ?? profile?.default_alert_days ?? 3,
        txIds: [tx.id],
        summary: {
          personId: tx.person.id,
          personName: tx.person.name,
          whatsappPhone: tx.person.whatsapp_phone ?? "",
          dueMonthISO,
          earliestDueDateISO: dueDateISO,
          minDaysRemaining: daysRemaining,
          totalPending: Number(tx.amount),
          items: [alertItem],
        },
      });
    } else {
      existing.txIds.push(tx.id);
      existing.summary.items.push(alertItem);
      existing.summary.totalPending = Number(
        (existing.summary.totalPending + Number(tx.amount)).toFixed(2)
      );
      if (daysRemaining < existing.summary.minDaysRemaining) {
        existing.summary.minDaysRemaining = daysRemaining;
        existing.summary.earliestDueDateISO = dueDateISO;
      }
    }
  }

  const groups = Array.from(mapByPerson.values()).sort((a, b) => {
    // Terceiros com vencimento mais próximo primeiro; "Eu" por último
    if (a.isSelf !== b.isSelf) return a.isSelf ? 1 : -1;
    return a.summary.minDaysRemaining - b.summary.minDaysRemaining;
  });

  function urgencyBadge(days: number, alertThreshold: number) {
    if (days < 0) {
      return {
        label: `Atrasado há ${Math.abs(days)}d`,
        cls: "bg-rose-500/15 text-rose-300 border-rose-500/30",
      };
    }
    if (days === 0) {
      return {
        label: "Vence HOJE",
        cls: "bg-rose-500/15 text-rose-300 border-rose-500/30",
      };
    }
    if (days <= alertThreshold) {
      return {
        label: `Vence em ${days}d`,
        cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
      };
    }
    return {
      label: `Vence em ${days}d`,
      cls: "bg-zinc-800 text-zinc-300 border-zinc-700",
    };
  }

  async function handleCopy(summary: PersonBillingSummary) {
    const msg = buildWhatsAppChargeMessage(summary, profile?.pix_key);
    await navigator.clipboard.writeText(msg);
    setCopiedId(summary.personId);
    setTimeout(() => setCopiedId(null), 2000);
  }

  async function handleMarkPaid(personId: string, txIds: string[]) {
    setPayingPersonId(personId);
    try {
      await onMarkPersonPaid(personId, txIds);
    } finally {
      setPayingPersonId(null);
    }
  }

  if (groups.length === 0) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-8 text-center space-y-2">
        <Bell className="w-8 h-8 text-zinc-500 mx-auto" />
        <p className="text-sm font-medium text-zinc-200">
          Nenhum valor pendente neste mês!
        </p>
        <p className="text-xs text-zinc-400">
          Quando houver gastos pendentes por responsável, os alertas de vencimento e botões de
          cobrança no WhatsApp aparecerão aqui.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-zinc-100">
            Alertas de Vencimento por Responsável
          </h2>
          <p className="text-xs text-zinc-400">
            Valores agrupados por quem realmente vai pagar, prontos para enviar no WhatsApp.
          </p>
        </div>
        {!profile?.pix_key && (
          <span className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 px-2.5 py-1 rounded-lg">
            Dica: cadastre sua Chave Pix em Configurações para sair na mensagem
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {groups.map(({ summary, isSelf, alertDaysBefore, txIds }) => {
          const badge = urgencyBadge(summary.minDaysRemaining, alertDaysBefore);
          const message = buildWhatsAppChargeMessage(summary, profile?.pix_key);
          const waUrl = buildWhatsAppUrl(summary.whatsappPhone, message);

          return (
            <div
              key={summary.personId}
              className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-semibold text-zinc-100">
                      {summary.personName}
                    </h3>
                    {isSelf && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
                        Titular
                      </span>
                    )}
                    <span className={`text-xs px-2 py-0.5 rounded-full border ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Próximo vencimento: {formatDateBR(summary.earliestDueDateISO)} •{" "}
                    {summary.items.length} item(ns)
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-xs text-zinc-400">Total pendente</div>
                  <div className="text-lg font-bold text-emerald-400 tabular-nums">
                    {formatBRL(summary.totalPending)}
                  </div>
                </div>
              </div>

              {/* Itens resumidos */}
              <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 divide-y divide-zinc-800/70 max-h-48 overflow-y-auto">
                {summary.items.map((item, idx) => (
                  <div
                    key={`${item.description}-${idx}`}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="text-zinc-200 truncate font-medium">
                        {item.description}{" "}
                        {item.installment_label !== "Única" && (
                          <span className="text-zinc-400">({item.installment_label})</span>
                        )}
                      </div>
                      <div className="text-zinc-500">
                        {item.card_name} • vence {formatDateBR(item.due_date_iso)}
                      </div>
                    </div>
                    <span className="font-mono text-zinc-200 shrink-0">
                      {formatBRL(item.amount)}
                    </span>
                  </div>
                ))}
              </div>

              {/* Ações */}
              {!isSelf && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-w-[160px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs py-2.5 px-3 transition"
                  >
                    <MessageCircle className="w-4 h-4" />
                    Enviar no WhatsApp
                    <ExternalLink className="w-3 h-3 opacity-70" />
                  </a>

                  <button
                    type="button"
                    onClick={() => handleCopy(summary)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-xs font-medium py-2.5 px-3 transition"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedId === summary.personId ? "Copiado!" : "Copiar"}
                  </button>

                  <button
                    type="button"
                    disabled={payingPersonId === summary.personId}
                    onClick={() => handleMarkPaid(summary.personId, txIds)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-medium py-2.5 px-3 transition disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {payingPersonId === summary.personId ? "Salvando..." : "Marcar pago"}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
