"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Search,
  Trash2,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  addMonthsToYearMonth,
  formatBRL,
  formatDateBR,
  formatMonthISO,
  formatMonthLabelPT,
  getCurrentMonthISO,
} from "@/lib/finance";
import { QuickExpenseChat } from "./QuickExpenseChat";
import type { Card, Person, TransactionWithRelations } from "@/types/database";

export function DashboardClient({
  initialCards,
  initialPeople,
}: {
  initialCards: Card[];
  initialPeople: Person[];
}) {
  const [cards, setCards] = useState<Card[]>(initialCards);
  const [people] = useState<Person[]>(initialPeople);
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentMonthISO());
  const [transactions, setTransactions] = useState<TransactionWithRelations[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterCard, setFilterCard] = useState("all");
  const [filterPerson, setFilterPerson] = useState("all");

  const loadMonthData = useCallback(async (monthISO: string) => {
    setLoading(true);
    const supabase = createClient();

    const [{ data: txData }, { data: cardsData }] = await Promise.all([
      supabase
        .from("transactions")
        .select(
          "*, card:cards(id, name, due_day, closing_days_before, is_credit), person:people(id, name, whatsapp_phone, alert_days_before, is_self)"
        )
        .eq("due_month", monthISO)
        .order("purchase_date", { ascending: false })
        .order("created_at", { ascending: false }),
      supabase
        .from("cards")
        .select("*")
        .order("is_credit", { ascending: false })
        .order("name", { ascending: true }),
    ]);

    setTransactions((txData ?? []) as TransactionWithRelations[]);
    if (cardsData) setCards(cardsData as Card[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadMonthData(selectedMonth);
  }, [selectedMonth, loadMonthData]);

  function shiftMonth(offset: number) {
    const [y, m] = selectedMonth.split("-").map(Number);
    const next = addMonthsToYearMonth(y, m, offset);
    setSelectedMonth(formatMonthISO(next.year, next.month));
  }

  async function togglePaid(tx: TransactionWithRelations) {
    if (tx.reimbursement_status === "own") return;
    const nextStatus = tx.reimbursement_status === "paid" ? "pending" : "paid";
    const supabase = createClient();
    const { error } = await supabase
      .from("transactions")
      .update({
        reimbursement_status: nextStatus,
        paid_at: nextStatus === "paid" ? new Date().toISOString() : null,
      })
      .eq("id", tx.id);

    if (!error) {
      setTransactions((prev) =>
        prev.map((item) =>
          item.id === tx.id ? { ...item, reimbursement_status: nextStatus } : item
        )
      );
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Excluir este lançamento?")) return;
    const supabase = createClient();
    const { error } = await supabase.from("transactions").delete().eq("id", id);
    if (!error) {
      setTransactions((prev) => prev.filter((item) => item.id !== id));
    }
  }

  const stats = useMemo(() => {
    let total = 0;
    let own = 0;
    let pendingThirdParty = 0;
    let paidThirdParty = 0;

    const byCard = new Map<string, { name: string; dueDay: number; total: number }>();
    const byPerson = new Map<
      string,
      { name: string; isSelf: boolean; pending: number; paid: number; total: number }
    >();

    for (const tx of transactions) {
      const amount = Number(tx.amount);
      total += amount;

      if (tx.reimbursement_status === "own" || tx.person?.is_self) {
        own += amount;
      } else if (tx.reimbursement_status === "paid") {
        paidThirdParty += amount;
      } else {
        pendingThirdParty += amount;
      }

      const cardName = tx.card?.name ?? "Outro";
      const cEntry = byCard.get(cardName) ?? {
        name: cardName,
        dueDay: tx.card?.due_day ?? 1,
        total: 0,
      };
      cEntry.total += amount;
      byCard.set(cardName, cEntry);

      const personName = tx.person?.name ?? "Desconhecido";
      const pEntry = byPerson.get(personName) ?? {
        name: personName,
        isSelf: Boolean(tx.person?.is_self),
        pending: 0,
        paid: 0,
        total: 0,
      };
      pEntry.total += amount;
      if (tx.reimbursement_status === "pending") pEntry.pending += amount;
      if (tx.reimbursement_status === "paid") pEntry.paid += amount;
      byPerson.set(personName, pEntry);
    }

    return {
      total,
      own,
      pendingThirdParty,
      paidThirdParty,
      byCard: Array.from(byCard.values()).sort((a, b) => b.total - a.total),
      byPerson: Array.from(byPerson.values()).sort((a, b) => b.total - a.total),
    };
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (filterCard !== "all" && tx.card_id !== filterCard) return false;
      if (filterPerson !== "all" && tx.person_id !== filterPerson) return false;
      if (q && !tx.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [transactions, search, filterCard, filterPerson]);

  return (
    <div className="space-y-6">
      <QuickExpenseChat
        cards={cards}
        people={people}
        onSaved={() => loadMonthData(selectedMonth)}
      />

      {/* Seletor de Mês */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-zinc-100">
            Faturas de {formatMonthLabelPT(selectedMonth)}
          </h1>
          <p className="text-xs text-zinc-400">
            Visão consolidada por vencimento, cartão e responsável
          </p>
        </div>

        <div className="inline-flex items-center rounded-xl border border-zinc-800 bg-zinc-900 p-1">
          <button
            onClick={() => shiftMonth(-1)}
            className="p-2 rounded-lg hover:bg-zinc-800 text-zinc-300 cursor-pointer"
            title="Mês anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={() => setSelectedMonth(getCurrentMonthISO())}
            className="px-3 text-xs font-medium text-zinc-200 hover:text-emerald-400 cursor-pointer"
          >
            {formatMonthLabelPT(selectedMonth)}
          </button>
          <button
            onClick={() => shiftMonth(1)}
            className="p-2 rounded-lg hover:bg-zinc-800 text-zinc-300 cursor-pointer"
            title="Próximo mês"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4">
          <div className="text-xs text-zinc-400">Total das Faturas</div>
          <div className="text-xl sm:text-2xl font-bold text-zinc-100 mt-1 tabular-nums">
            {formatBRL(stats.total)}
          </div>
        </div>
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4">
          <div className="text-xs text-zinc-400">Minha Parte (Eu)</div>
          <div className="text-xl sm:text-2xl font-bold text-sky-400 mt-1 tabular-nums">
            {formatBRL(stats.own)}
          </div>
        </div>
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4">
          <div className="text-xs text-zinc-400">A Receber (Pendente)</div>
          <div className="text-xl sm:text-2xl font-bold text-amber-400 mt-1 tabular-nums">
            {formatBRL(stats.pendingThirdParty)}
          </div>
        </div>
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4">
          <div className="text-xs text-zinc-400">Já Reembolsado</div>
          <div className="text-xl sm:text-2xl font-bold text-emerald-400 mt-1 tabular-nums">
            {formatBRL(stats.paidThirdParty)}
          </div>
        </div>
      </div>

      {/* Resumos por Cartão e por Responsável */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 space-y-3">
          <h3 className="text-sm font-semibold text-zinc-200">Por Cartão</h3>
          {stats.byCard.length === 0 ? (
            <p className="text-xs text-zinc-500">Nenhum lançamento neste mês.</p>
          ) : (
            <div className="space-y-2">
              {stats.byCard.map((c) => (
                <div
                  key={c.name}
                  className="flex items-center justify-between text-sm py-1.5 border-b border-zinc-800/70 last:border-0"
                >
                  <div>
                    <span className="font-medium text-zinc-200">{c.name}</span>
                    <span className="text-xs text-zinc-500 ml-2">vence dia {c.dueDay}</span>
                  </div>
                  <span className="font-semibold tabular-nums text-zinc-100">
                    {formatBRL(c.total)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 space-y-3">
          <h3 className="text-sm font-semibold text-zinc-200">Por Responsável (Dono)</h3>
          {stats.byPerson.length === 0 ? (
            <p className="text-xs text-zinc-500">Nenhum lançamento neste mês.</p>
          ) : (
            <div className="space-y-2">
              {stats.byPerson.map((p) => (
                <div
                  key={p.name}
                  className="flex items-center justify-between text-sm py-1.5 border-b border-zinc-800/70 last:border-0"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-zinc-200">{p.name}</span>
                    {!p.isSelf && p.pending > 0 && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
                        falta {formatBRL(p.pending)}
                      </span>
                    )}
                    {!p.isSelf && p.pending === 0 && p.paid > 0 && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                        quitado
                      </span>
                    )}
                  </div>
                  <span className="font-semibold tabular-nums text-zinc-100">
                    {formatBRL(p.total)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Lista de Lançamentos */}
      <section className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-200">
            Lançamentos ({filteredTransactions.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar..."
                className="rounded-lg bg-zinc-950 border border-zinc-800 pl-8 pr-2.5 py-1.5 text-xs text-zinc-100"
              />
            </div>
            <select
              value={filterCard}
              onChange={(e) => setFilterCard(e.target.value)}
              className="rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200"
            >
              <option value="all">Todos os cartões</option>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={filterPerson}
              onChange={(e) => setFilterPerson(e.target.value)}
              className="rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200"
            >
              <option value="all">Todos os responsáveis</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="py-8 text-center text-xs text-zinc-500">Carregando lançamentos...</div>
        ) : filteredTransactions.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">
            Nenhum lançamento encontrado neste mês. Use o campo de texto acima ou importe uma
            fatura.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-zinc-400 border-b border-zinc-800">
                <tr>
                  <th className="py-2 pr-3 font-medium">Compra</th>
                  <th className="py-2 pr-3 font-medium">Descrição</th>
                  <th className="py-2 pr-3 font-medium">Cartão</th>
                  <th className="py-2 pr-3 font-medium">Dono</th>
                  <th className="py-2 pr-3 font-medium">Parcela</th>
                  <th className="py-2 pr-3 font-medium text-right">Valor</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 text-right font-medium">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {filteredTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-zinc-800/30">
                    <td className="py-2.5 pr-3 text-zinc-400 whitespace-nowrap">
                      {formatDateBR(tx.purchase_date)}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-zinc-100">
                      {tx.description}
                    </td>
                    <td className="py-2.5 pr-3 text-zinc-300 whitespace-nowrap">
                      {tx.card?.name ?? "-"}
                    </td>
                    <td className="py-2.5 pr-3 text-zinc-300 whitespace-nowrap">
                      {tx.person?.name ?? "-"}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 font-mono">
                        {tx.installment_label}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-zinc-100 whitespace-nowrap">
                      {formatBRL(Number(tx.amount))}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {tx.reimbursement_status === "own" ? (
                        <span className="text-zinc-500">Próprio</span>
                      ) : (
                        <button
                          onClick={() => togglePaid(tx)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer transition ${
                            tx.reimbursement_status === "paid"
                              ? "bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                              : "bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                          }`}
                        >
                          {tx.reimbursement_status === "paid" ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" /> Pago
                            </>
                          ) : (
                            <>
                              <Clock className="w-3 h-3" /> Pendente
                            </>
                          )}
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        onClick={() => handleDelete(tx.id)}
                        title="Excluir"
                        className="p-1 text-zinc-500 hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
