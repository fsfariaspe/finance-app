"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  FileUp,
  LayoutDashboard,
  LogOut,
  Search,
  Settings,
  Trash2,
  Wallet,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { Card, Person, Profile, TransactionWithRelations } from "@/types/database";
import {
  addMonthsToYearMonth,
  formatBRL,
  formatDateBR,
  formatMonthISO,
  formatMonthLabelPT,
  getCurrentMonthISO,
} from "@/lib/finance";
import { QuickTextEntry } from "./QuickTextEntry";
import { AlertsPanel } from "./AlertsPanel";
import { InvoiceImporter } from "./InvoiceImporter";
import { SettingsPanel } from "./SettingsPanel";

type ActiveTab = "dashboard" | "alerts" | "import" | "settings";

interface FinanceAppShellProps {
  userId: string;
  userEmail: string;
  initialProfile: Profile | null;
  initialCards: Card[];
  initialPeople: Person[];
  initialTransactions: TransactionWithRelations[];
  initialMonthISO: string;
}

export function FinanceAppShell({
  userId,
  userEmail,
  initialProfile,
  initialCards,
  initialPeople,
  initialTransactions,
  initialMonthISO,
}: FinanceAppShellProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<ActiveTab>("dashboard");
  const [selectedMonth, setSelectedMonth] = useState(initialMonthISO || getCurrentMonthISO());

  const [profile, setProfile] = useState<Profile | null>(initialProfile);
  const [cards, setCards] = useState<Card[]>(initialCards);
  const [people, setPeople] = useState<Person[]>(initialPeople);
  const [transactions, setTransactions] =
    useState<TransactionWithRelations[]>(initialTransactions);
  const [loadingMonth, setLoadingMonth] = useState(false);

  // Filtros da tabela
  const [search, setSearch] = useState("");
  const [filterCardId, setFilterCardId] = useState("");
  const [filterPersonId, setFilterPersonId] = useState("");

  const fetchAllForMonth = useCallback(async (monthISO: string) => {
    setLoadingMonth(true);
    try {
      const supabase = createClient();
      const [profRes, cardsRes, peopleRes, txRes] = await Promise.all([
        supabase.from("profiles").select("*").maybeSingle(),
        supabase.from("cards").select("*").eq("active", true).order("name"),
        supabase
          .from("people")
          .select("*")
          .eq("active", true)
          .order("is_self", { ascending: false })
          .order("name"),
        supabase
          .from("transactions")
          .select(
            "*, card:cards(id,name,due_day,closing_days_before,is_credit), person:people(id,name,whatsapp_phone,alert_days_before,is_self)"
          )
          .eq("due_month", monthISO)
          .order("purchase_date", { ascending: false })
          .order("created_at", { ascending: false }),
      ]);

      if (profRes.data) setProfile(profRes.data as Profile);
      if (cardsRes.data) setCards(cardsRes.data as Card[]);
      if (peopleRes.data) setPeople(peopleRes.data as Person[]);
      if (txRes.data) setTransactions(txRes.data as unknown as TransactionWithRelations[]);
    } finally {
      setLoadingMonth(false);
    }
  }, []);

  async function changeMonth(offset: number) {
    const year = Number(selectedMonth.slice(0, 4));
    const month = Number(selectedMonth.slice(5, 7));
    const next = addMonthsToYearMonth(year, month, offset);
    const nextISO = formatMonthISO(next.year, next.month);
    setSelectedMonth(nextISO);
    await fetchAllForMonth(nextISO);
  }

  async function toggleTransactionPaid(tx: TransactionWithRelations) {
    if (tx.reimbursement_status === "own") return;
    const nextStatus = tx.reimbursement_status === "paid" ? "pending" : "paid";
    const supabase = createClient();
    await supabase
      .from("transactions")
      .update({
        reimbursement_status: nextStatus,
        paid_at: nextStatus === "paid" ? new Date().toISOString() : null,
      })
      .eq("id", tx.id);
    await fetchAllForMonth(selectedMonth);
  }

  async function markPersonPaid(_personId: string, txIds: string[]) {
    const supabase = createClient();
    await supabase
      .from("transactions")
      .update({
        reimbursement_status: "paid",
        paid_at: new Date().toISOString(),
      })
      .in("id", txIds);
    await fetchAllForMonth(selectedMonth);
  }

  async function deleteTransaction(id: string) {
    const supabase = createClient();
    await supabase.from("transactions").delete().eq("id", id);
    await fetchAllForMonth(selectedMonth);
  }

  async function handleLogout() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  // Métricas mensais
  const metrics = useMemo(() => {
    let total = 0;
    let ownTotal = 0;
    let thirdPartyPending = 0;
    let thirdPartyPaid = 0;
    const byCard = new Map<string, { name: string; dueDay: number; total: number }>();

    for (const tx of transactions) {
      const amt = Number(tx.amount);
      total += amt;
      if (tx.reimbursement_status === "own" || tx.person?.is_self) {
        ownTotal += amt;
      } else if (tx.reimbursement_status === "paid") {
        thirdPartyPaid += amt;
      } else {
        thirdPartyPending += amt;
      }

      if (tx.card) {
        const entry = byCard.get(tx.card.id) ?? {
          name: tx.card.name,
          dueDay: tx.card.due_day,
          total: 0,
        };
        entry.total += amt;
        byCard.set(tx.card.id, entry);
      }
    }

    const pendingPeopleCount = new Set(
      transactions
        .filter((t) => t.reimbursement_status === "pending" && !t.person?.is_self)
        .map((t) => t.person_id)
    ).size;

    return {
      total,
      ownTotal,
      thirdPartyPending,
      thirdPartyPaid,
      pendingPeopleCount,
      byCard: Array.from(byCard.values()).sort((a, b) => b.total - a.total),
    };
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (filterCardId && tx.card_id !== filterCardId) return false;
      if (filterPersonId && tx.person_id !== filterPersonId) return false;
      if (q) {
        const hay = `${tx.description} ${tx.card?.name ?? ""} ${tx.person?.name ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, search, filterCardId, filterPersonId]);

  const tabs: { id: ActiveTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: "dashboard", label: "Painel", icon: <LayoutDashboard className="w-4 h-4" /> },
    {
      id: "alerts",
      label: "Alertas",
      icon: <Bell className="w-4 h-4" />,
      badge: metrics.pendingPeopleCount || undefined,
    },
    { id: "import", label: "Ler Fatura", icon: <FileUp className="w-4 h-4" /> },
    { id: "settings", label: "Config.", icon: <Settings className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-zinc-950 text-zinc-100 pb-20 sm:pb-6">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-zinc-800/90 bg-zinc-950/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <Wallet className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-zinc-100 truncate">Finance App</h1>
              <p className="text-[11px] text-zinc-500 truncate hidden sm:block">{userEmail}</p>
            </div>
          </div>

          {/* Navegação Desktop */}
          <nav className="hidden sm:flex items-center gap-1 bg-zinc-900 border border-zinc-800 rounded-xl p-1">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  activeTab === tab.id
                    ? "bg-emerald-500 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {tab.icon}
                {tab.label}
                {tab.badge && (
                  <span
                    className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[11px] font-bold ${
                      activeTab === tab.id
                        ? "bg-zinc-950/20 text-zinc-950"
                        : "bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            ))}
          </nav>

          {/* Seletor de Mês + Sair */}
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center rounded-xl border border-zinc-800 bg-zinc-900">
              <button
                type="button"
                onClick={() => changeMonth(-1)}
                className="p-1.5 text-zinc-400 hover:text-zinc-100"
                title="Mês anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 text-xs font-medium text-zinc-200 whitespace-nowrap">
                {formatMonthLabelPT(selectedMonth).slice(0, 3)}/{selectedMonth.slice(0, 4)}
              </span>
              <button
                type="button"
                onClick={() => changeMonth(1)}
                className="p-1.5 text-zinc-400 hover:text-zinc-100"
                title="Próximo mês"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              title="Sair"
              className="p-2 rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-rose-400 transition"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Conteúdo Principal */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-5 space-y-5">
        {activeTab === "dashboard" && (
          <>
            <QuickTextEntry
              cards={cards}
              people={people}
              onSaved={() => fetchAllForMonth(selectedMonth)}
            />

            {/* KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <KpiCard label="Total do Mês" value={formatBRL(metrics.total)} accent="text-zinc-100" />
              <KpiCard label="Minha Parte (Eu)" value={formatBRL(metrics.ownTotal)} accent="text-sky-400" />
              <KpiCard
                label="A Receber (Terceiros)"
                value={formatBRL(metrics.thirdPartyPending)}
                accent="text-amber-400"
              />
              <KpiCard
                label="Já Reembolsado"
                value={formatBRL(metrics.thirdPartyPaid)}
                accent="text-emerald-400"
              />
            </div>

            {/* Resumo por Cartão */}
            {metrics.byCard.length > 0 && (
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {metrics.byCard.map((c) => (
                  <div
                    key={c.name}
                    className="min-w-[170px] rounded-xl border border-zinc-800 bg-zinc-900/60 px-3.5 py-2.5 shrink-0"
                  >
                    <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                      <CreditCard className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="truncate">{c.name}</span>
                    </div>
                    <div className="text-sm font-bold text-zinc-100 mt-1 tabular-nums">
                      {formatBRL(c.total)}
                    </div>
                    <div className="text-[11px] text-zinc-500">Vence dia {c.dueDay}</div>
                  </div>
                ))}
              </div>
            )}

            {/* Tabela de Lançamentos */}
            <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Lançamentos de {formatMonthLabelPT(selectedMonth)}{" "}
                  <span className="text-zinc-500 font-normal">
                    ({filteredTransactions.length})
                  </span>
                </h2>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <div className="relative flex-1 sm:w-48">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Buscar..."
                      className="w-full rounded-lg bg-zinc-950 border border-zinc-800 pl-8 pr-2.5 py-1.5 text-xs text-zinc-100"
                    />
                  </div>
                  <select
                    value={filterCardId}
                    onChange={(e) => setFilterCardId(e.target.value)}
                    className="rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200"
                  >
                    <option value="">Todos cartões</option>
                    {cards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={filterPersonId}
                    onChange={(e) => setFilterPersonId(e.target.value)}
                    className="rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200"
                  >
                    <option value="">Todos responsáveis</option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {loadingMonth ? (
                <div className="py-10 text-center text-xs text-zinc-400">Carregando...</div>
              ) : filteredTransactions.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-400">
                  Nenhum lançamento neste mês. Digite um gasto acima ou use &quot;Ler Fatura&quot;.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse min-w-[640px]">
                    <thead>
                      <tr className="border-b border-zinc-800 text-zinc-400">
                        <th className="py-2 pr-2">Compra</th>
                        <th className="py-2 px-2">Descrição</th>
                        <th className="py-2 px-2">Cartão</th>
                        <th className="py-2 px-2">Responsável</th>
                        <th className="py-2 px-2">Parcela</th>
                        <th className="py-2 px-2 text-right">Valor</th>
                        <th className="py-2 px-2">Status</th>
                        <th className="py-2 pl-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/70">
                      {filteredTransactions.map((tx) => (
                        <tr key={tx.id} className="hover:bg-zinc-900/80">
                          <td className="py-2.5 pr-2 font-mono text-zinc-400 whitespace-nowrap">
                            {formatDateBR(tx.purchase_date)}
                          </td>
                          <td className="py-2.5 px-2 font-medium text-zinc-100">
                            {tx.description}
                          </td>
                          <td className="py-2.5 px-2 text-zinc-300 whitespace-nowrap">
                            {tx.card?.name ?? "—"}
                          </td>
                          <td className="py-2.5 px-2 text-zinc-300 whitespace-nowrap">
                            {tx.person?.name ?? "—"}
                          </td>
                          <td className="py-2.5 px-2 font-mono text-zinc-400 whitespace-nowrap">
                            {tx.installment_label}
                          </td>
                          <td className="py-2.5 px-2 font-mono font-semibold text-zinc-100 text-right whitespace-nowrap">
                            {formatBRL(Number(tx.amount))}
                          </td>
                          <td className="py-2.5 px-2 whitespace-nowrap">
                            {tx.reimbursement_status === "own" ? (
                              <span className="px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400">
                                Próprio
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => toggleTransactionPaid(tx)}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border transition ${
                                  tx.reimbursement_status === "paid"
                                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                    : "bg-amber-500/15 text-amber-300 border-amber-500/30 hover:bg-amber-500/25"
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
                          <td className="py-2.5 pl-2">
                            <button
                              type="button"
                              onClick={() => deleteTransaction(tx.id)}
                              className="text-zinc-500 hover:text-rose-400 p-1"
                              title="Excluir"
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
          </>
        )}

        {activeTab === "alerts" && (
          <AlertsPanel
            transactions={transactions}
            dueMonthISO={selectedMonth}
            profile={profile}
            onMarkPersonPaid={markPersonPaid}
          />
        )}

        {activeTab === "import" && (
          <InvoiceImporter
            cards={cards}
            people={people}
            onImported={async () => {
              await fetchAllForMonth(selectedMonth);
              setActiveTab("dashboard");
            }}
          />
        )}

        {activeTab === "settings" && (
          <SettingsPanel
            userId={userId}
            profile={profile}
            cards={cards}
            people={people}
            onRefresh={() => fetchAllForMonth(selectedMonth)}
          />
        )}
      </main>

      {/* Navegação Inferior Mobile (PWA) */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-20 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur-md px-2 py-1.5 grid grid-cols-4 gap-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[11px] font-medium transition ${
              activeTab === tab.id ? "text-emerald-400 bg-emerald-500/10" : "text-zinc-400"
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {tab.badge && (
              <span className="absolute top-1 right-4 w-4 h-4 rounded-full bg-amber-500 text-zinc-950 text-[10px] font-bold flex items-center justify-center">
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </nav>
    </div>
  );
}

function KpiCard({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3.5 sm:p-4">
      <div className="text-xs text-zinc-400">{label}</div>
      <div className={`text-lg sm:text-xl font-bold mt-1 tabular-nums ${accent}`}>{value}</div>
    </div>
  );
}
