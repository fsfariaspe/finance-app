"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CreditCard,
  ExternalLink,
  Inbox,
  Landmark,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Unlink,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type {
  Card,
  Person,
  PluggyConnection,
  TransactionWithRelations,
} from "@/types/database";
import type { PluggyAccountResponse } from "@/lib/pluggy";
import type { OpenFinanceSyncResult } from "@/lib/open-finance-sync";
import { groupReviewTransactions } from "@/lib/open-finance";
import { formatBRL, formatDateBR, formatMonthLabelPT } from "@/lib/finance";

interface OpenFinanceClientProps {
  pluggyConfigured: boolean;
  initialConnections: PluggyConnection[];
  initialCards: Card[];
  initialPeople: Person[];
  initialReviewItems: TransactionWithRelations[];
}

export function OpenFinanceClient({
  pluggyConfigured,
  initialConnections,
  initialCards,
  initialPeople,
  initialReviewItems,
}: OpenFinanceClientProps) {
  const router = useRouter();
  const [connections, setConnections] = useState<PluggyConnection[]>(initialConnections);
  const [cards, setCards] = useState<Card[]>(initialCards);
  const [reviewItems, setReviewItems] = useState<TransactionWithRelations[]>(initialReviewItems);

  // Adicionar Item ID da Pluggy
  const [newItemId, setNewItemId] = useState("");
  const [addingItem, setAddingItem] = useState(false);
  const [discoveredAccounts, setDiscoveredAccounts] = useState<{
    itemId: string;
    institutionName: string;
    accounts: PluggyAccountResponse[];
  } | null>(null);
  const [loadingAccountsFor, setLoadingAccountsFor] = useState<string | null>(null);

  // Sincronização
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<OpenFinanceSyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Triagem
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [approvingAll, setApprovingAll] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const linkedCards = cards.filter((c) => Boolean(c.pluggy_account_id));
  const reviewGroups = useMemo(() => groupReviewTransactions(reviewItems), [reviewItems]);

  const refreshReviewQueue = useCallback(async () => {
    const supabase = createClient();
    const { data, error: fetchErr } = await supabase
      .from("transactions")
      .select(
        "*, card:cards(id,name,due_day,closing_days_before,is_credit), person:people(id,name,whatsapp_phone,alert_days_before,is_self)"
      )
      .eq("needs_review", true)
      .order("purchase_date", { ascending: false })
      .order("created_at", { ascending: false });

    if (fetchErr) {
      setError(`Erro ao carregar fila de triagem: ${fetchErr.message}`);
      return;
    }
    if (data) {
      setReviewItems(data as unknown as TransactionWithRelations[]);
    }
  }, []);

  // Garante dados sempre atualizados ao voltar para a aba Bancos (ignora cache do router)
  useEffect(() => {
    void refreshReviewQueue();
  }, [refreshReviewQueue]);

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    if (!newItemId.trim()) return;
    setError(null);
    setInfoMsg(null);
    setAddingItem(true);

    try {
      const res = await fetch("/api/open-finance/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pluggy_item_id: newItemId.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Erro ao conectar Item ID.");

      const conn = json.connection as PluggyConnection;
      setConnections((prev) => [
        conn,
        ...prev.filter((c) => c.pluggy_item_id !== conn.pluggy_item_id),
      ]);
      setDiscoveredAccounts({
        itemId: conn.pluggy_item_id,
        institutionName: conn.institution_name,
        accounts: (json.accounts ?? []) as PluggyAccountResponse[],
      });
      setNewItemId("");
      setInfoMsg(
        `Conexão "${conn.institution_name}" validada! Vincule abaixo a conta/cartão ao seu cartão do app.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao validar Item ID.");
    } finally {
      setAddingItem(false);
    }
  }

  async function handleInspectConnection(conn: PluggyConnection) {
    setError(null);
    setLoadingAccountsFor(conn.pluggy_item_id);
    try {
      const res = await fetch(
        `/api/open-finance/items?itemId=${encodeURIComponent(conn.pluggy_item_id)}`
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Erro ao buscar contas na Pluggy.");

      setDiscoveredAccounts({
        itemId: conn.pluggy_item_id,
        institutionName: conn.institution_name,
        accounts: (json.accounts ?? []) as PluggyAccountResponse[],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao listar contas.");
    } finally {
      setLoadingAccountsFor(null);
    }
  }

  async function handleDeleteConnection(conn: PluggyConnection) {
    setError(null);
    const res = await fetch(`/api/open-finance/items?id=${encodeURIComponent(conn.id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setConnections((prev) => prev.filter((c) => c.id !== conn.id));
      if (discoveredAccounts?.itemId === conn.pluggy_item_id) {
        setDiscoveredAccounts(null);
      }
    }
  }

  async function handleLinkAccount(cardId: string, accountId: string, itemId: string) {
    if (!cardId) return;
    setError(null);
    const supabase = createClient();
    const { error: updErr } = await supabase
      .from("cards")
      .update({ pluggy_account_id: accountId, pluggy_item_id: itemId })
      .eq("id", cardId);

    if (updErr) {
      setError(`Erro ao vincular cartão: ${updErr.message}`);
      return;
    }

    setCards((prev) =>
      prev.map((c) =>
        c.id === cardId
          ? { ...c, pluggy_account_id: accountId, pluggy_item_id: itemId }
          : c
      )
    );
    setInfoMsg("Conta Pluggy vinculada ao cartão com sucesso!");
  }

  async function handleUnlinkCard(cardId: string) {
    const supabase = createClient();
    const { error: updErr } = await supabase
      .from("cards")
      .update({ pluggy_account_id: null, pluggy_item_id: null })
      .eq("id", cardId);

    if (!updErr) {
      setCards((prev) =>
        prev.map((c) =>
          c.id === cardId ? { ...c, pluggy_account_id: null, pluggy_item_id: null } : c
        )
      );
    }
  }

  async function handleSyncNow() {
    setError(null);
    setInfoMsg(null);
    setSyncResult(null);
    setSyncing(true);
    try {
      const res = await fetch("/api/open-finance/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ daysBack: 45 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Erro na sincronização.");

      setSyncResult(json as OpenFinanceSyncResult);
      await refreshReviewQueue();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao sincronizar bancos.");
    } finally {
      setSyncing(false);
    }
  }

  async function handleChangeOwnerMany(txIds: string[], groupKey: string, newPersonId: string) {
    const person = initialPeople.find((p) => p.id === newPersonId);
    if (!person || txIds.length === 0) return;
    setError(null);
    setBusyKey(groupKey);
    try {
      const supabase = createClient();
      const nextStatus = person.is_self ? "own" : "pending";
      const { data: updated, error: updErr } = await supabase
        .from("transactions")
        .update({
          person_id: person.id,
          reimbursement_status: nextStatus,
        })
        .in("id", txIds)
        .select("id");

      if (updErr) {
        setError(`Erro ao trocar responsável: ${updErr.message}`);
        return;
      }
      if (!updated || updated.length === 0) {
        setError("Nenhum lançamento foi atualizado no banco. Recarregue a página e tente novamente.");
        return;
      }

      const idSet = new Set(updated.map((r) => String(r.id)));
      setReviewItems((prev) =>
        prev.map((item) =>
          idSet.has(item.id)
            ? {
                ...item,
                person_id: person.id,
                reimbursement_status: nextStatus,
                person: {
                  id: person.id,
                  name: person.name,
                  whatsapp_phone: person.whatsapp_phone,
                  alert_days_before: person.alert_days_before,
                  is_self: person.is_self,
                },
              }
            : item
        )
      );
      router.refresh();
    } finally {
      setBusyKey(null);
    }
  }

  async function handleApproveMany(txIds: string[], groupKey: string) {
    if (txIds.length === 0) return;
    setError(null);
    setBusyKey(groupKey);
    try {
      const supabase = createClient();
      const { data: updated, error: updErr } = await supabase
        .from("transactions")
        .update({ needs_review: false })
        .in("id", txIds)
        .select("id");

      if (updErr) {
        setError(`Erro ao aprovar lançamento(s): ${updErr.message}`);
        return;
      }
      if (!updated || updated.length === 0) {
        setError("Nenhum lançamento foi aprovado no banco. Verifique as permissões no Supabase.");
        return;
      }

      const idSet = new Set(updated.map((r) => String(r.id)));
      setReviewItems((prev) => prev.filter((item) => !idSet.has(item.id)));
      router.refresh();
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDiscardMany(txIds: string[], groupKey: string) {
    if (txIds.length === 0) return;
    setError(null);
    setBusyKey(groupKey);
    try {
      const supabase = createClient();
      const { data: deleted, error: delErr } = await supabase
        .from("transactions")
        .delete()
        .in("id", txIds)
        .select("id");

      if (delErr) {
        setError(`Erro ao descartar lançamento(s): ${delErr.message}`);
        return;
      }
      if (!deleted || deleted.length === 0) {
        setError("Nenhum lançamento foi excluído no banco.");
        return;
      }

      const idSet = new Set(deleted.map((r) => String(r.id)));
      setReviewItems((prev) => prev.filter((item) => !idSet.has(item.id)));
      router.refresh();
    } finally {
      setBusyKey(null);
    }
  }

  async function handleApproveAll() {
    if (reviewItems.length === 0) return;
    setError(null);
    setApprovingAll(true);
    try {
      const supabase = createClient();
      const ids = reviewItems.map((i) => i.id);
      const { data: updated, error: updErr } = await supabase
        .from("transactions")
        .update({ needs_review: false })
        .in("id", ids)
        .select("id");

      if (updErr) {
        setError(`Erro ao aprovar todos: ${updErr.message}`);
        return;
      }
      if (!updated || updated.length === 0) {
        setError("Nenhum lançamento foi aprovado no banco.");
        return;
      }

      setReviewItems([]);
      setInfoMsg(`${updated.length} lançamento(s) aprovado(s) com sucesso!`);
      router.refresh();
    } finally {
      setApprovingAll(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header + Botão Sincronizar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-zinc-100 flex items-center gap-2">
            <Landmark className="w-5 h-5 text-emerald-400" />
            Open Finance (Meu Pluggy) &amp; Triagem
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Receba compras automaticamente dos seus 5 bancos com deduplicação e confirme quem é o
            dono de cada gasto.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSyncNow}
          disabled={!pluggyConfigured || linkedCards.length === 0 || syncing}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 disabled:cursor-not-allowed text-zinc-950 font-semibold text-xs sm:text-sm px-4 py-2.5 transition cursor-pointer"
        >
          {syncing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <RefreshCw className="w-4 h-4" />
          )}
          {syncing ? "Sincronizando bancos..." : "Sincronizar Bancos Agora"}
        </button>
      </div>

      {/* Avisos */}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {infoMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300">
          {infoMsg}
        </div>
      )}

      {syncResult && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs space-y-1.5">
          <div className="font-semibold text-emerald-300">
            Sincronização concluída ({syncResult.synced_cards} cartão(ões) consultado(s))
          </div>
          <div className="text-zinc-200 flex flex-wrap gap-x-4 gap-y-1">
            <span>
              Novas na triagem: <strong>{syncResult.imported_count}</strong>
            </span>
            <span>
              Já importadas: <strong>{syncResult.skipped_exact}</strong>
            </span>
            <span>
              Evitadas por deduplicação (texto/fatura):{" "}
              <strong>{syncResult.skipped_heuristic}</strong>
            </span>
            <span>
              Pagamentos/estornos ignorados: <strong>{syncResult.ignored_non_expense}</strong>
            </span>
          </div>
          {syncResult.errors.length > 0 && (
            <div className="pt-1 text-rose-300 space-y-0.5">
              {syncResult.errors.map((e, i) => (
                <div key={i}>
                  Erro em {e.card_name}: {e.error}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SEÇÃO 1: CAIXA DE TRIAGEM */}
      <section className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Inbox className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Caixa de Triagem ({reviewGroups.length}{" "}
              {reviewGroups.length === 1 ? "compra" : "compras"} • {reviewItems.length}{" "}
              {reviewItems.length === 1 ? "parcela" : "parcelas"})
            </h2>
          </div>

          {reviewItems.length > 0 && (
            <button
              type="button"
              disabled={approvingAll}
              onClick={handleApproveAll}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-medium px-3 py-1.5 transition cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              {approvingAll ? "Aprovando..." : "Aprovar todos"}
            </button>
          )}
        </div>

        {reviewItems.length === 0 ? (
          <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-6 text-center space-y-1">
            <p className="text-sm font-medium text-zinc-300">Caixa de triagem zerada!</p>
            <p className="text-xs text-zinc-500">
              Compras novas recebidas via Open Finance aparecerão aqui para você confirmar ou trocar
              o dono do gasto com 1 toque.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {reviewGroups.map((group) => {
              const lead = group.items[0];
              const groupIds = group.items.map((i) => i.id);
              const isExpanded = Boolean(expandedGroups[group.key]);
              const isBusy = busyKey === group.key;

              return (
                <div
                  key={group.key}
                  className="rounded-xl bg-zinc-950 border border-zinc-800 overflow-hidden text-xs"
                >
                  <div className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-zinc-100 text-sm">
                          {lead.description}
                        </span>
                        {group.isInstallmentGroup ? (
                          <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                            {group.items.length} parcelas ({group.minInstallment}/
                            {group.installmentTotal} a {group.maxInstallment}/
                            {group.installmentTotal})
                          </span>
                        ) : (
                          lead.installment_label !== "Única" && (
                            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
                              {lead.installment_label}
                            </span>
                          )
                        )}
                      </div>
                      <div className="text-zinc-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span>{lead.card?.name ?? "Cartão"}</span>
                        <span>• compra {formatDateBR(lead.purchase_date)}</span>
                        {group.isInstallmentGroup ? (
                          <span>
                            • faturas {formatMonthLabelPT(group.firstDueMonth)} →{" "}
                            {formatMonthLabelPT(group.lastDueMonth)}
                          </span>
                        ) : (
                          <span>• fatura {formatMonthLabelPT(lead.due_month)}</span>
                        )}
                      </div>
                      {group.isInstallmentGroup && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedGroups((prev) => ({
                              ...prev,
                              [group.key]: !prev[group.key],
                            }))
                          }
                          className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200 pt-0.5 cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          {isExpanded
                            ? "Ocultar parcelas individuais"
                            : `Ver ${group.items.length} parcelas individuais`}
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="text-right mr-1">
                        {group.isInstallmentGroup ? (
                          <>
                            <div className="font-mono font-bold text-sm text-zinc-100">
                              {formatBRL(Number(lead.amount))}
                              <span className="text-[11px] font-normal text-zinc-400">/mês</span>
                            </div>
                            <div className="text-[11px] font-mono text-zinc-500">
                              Total {formatBRL(group.totalAmount)}
                            </div>
                          </>
                        ) : (
                          <span className="font-mono font-bold text-sm text-zinc-100">
                            {formatBRL(Number(lead.amount))}
                          </span>
                        )}
                      </div>

                      <select
                        value={lead.person_id}
                        disabled={isBusy}
                        onChange={(e) =>
                          handleChangeOwnerMany(groupIds, group.key, e.target.value)
                        }
                        aria-label="Responsável pela compra"
                        className="rounded-lg bg-zinc-900 border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-100"
                      >
                        {initialPeople.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleApproveMany(groupIds, group.key)}
                        title={
                          group.isInstallmentGroup
                            ? `Aprovar todas as ${group.items.length} parcelas de uma vez`
                            : "Confirmar gasto e tirar da triagem"
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold px-2.5 py-1.5 transition cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {group.isInstallmentGroup ? `Aprovar (${group.items.length}x)` : "Aprovar"}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDiscardMany(groupIds, group.key)}
                        title={
                          group.isInstallmentGroup
                            ? `Descartar todas as ${group.items.length} parcelas`
                            : "Descartar (duplicata ou não é gasto)"
                        }
                        className="p-1.5 rounded-lg border border-zinc-800 text-zinc-400 hover:text-rose-400 hover:border-rose-500/40 transition cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Detalhamento opcional parcela a parcela */}
                  {group.isInstallmentGroup && isExpanded && (
                    <div className="border-t border-zinc-800/80 bg-zinc-900/40 divide-y divide-zinc-800/60">
                      {group.items.map((tx) => (
                        <div
                          key={tx.id}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="text-zinc-300 flex items-center gap-2">
                            <span className="font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200">
                              {tx.installment_label}
                            </span>
                            <span>Fatura {formatMonthLabelPT(tx.due_month)}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-zinc-200">
                              {formatBRL(Number(tx.amount))}
                            </span>
                            <select
                              value={tx.person_id}
                              disabled={busyKey === tx.id}
                              onChange={(e) =>
                                handleChangeOwnerMany([tx.id], tx.id, e.target.value)
                              }
                              className="rounded bg-zinc-950 border border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-200"
                            >
                              {initialPeople.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={busyKey === tx.id}
                              onClick={() => handleDiscardMany([tx.id], tx.id)}
                              className="text-zinc-500 hover:text-rose-400 p-0.5 cursor-pointer"
                              title="Descartar só esta parcela"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SEÇÃO 2: CONFIGURAÇÃO E CONEXÕES MEU PLUGGY */}
      <section className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Conexões Meu Pluggy ({connections.length} banco(s))
            </h2>
            <p className="text-xs text-zinc-400">
              Gratuito para uso pessoal (até ~5 bancos: Itaú, Santander, Nubank, Sam&apos;s e Mercado
              Pago).
            </p>
          </div>
          <span
            className={`text-[11px] px-2.5 py-1 rounded-full border ${
              pluggyConfigured
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-amber-500/30 bg-amber-500/10 text-amber-300"
            }`}
          >
            {pluggyConfigured ? "API Pluggy configurada" : "Falta configurar chaves no .env"}
          </span>
        </div>

        {!pluggyConfigured && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-100 space-y-2">
            <p className="font-semibold">Como ativar gratuitamente em 3 passos:</p>
            <ol className="list-decimal list-inside space-y-1 text-amber-200/90">
              <li>
                Acesse{" "}
                <a
                  href="https://meu.pluggy.ai"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline inline-flex items-center gap-0.5"
                >
                  meu.pluggy.ai <ExternalLink className="w-3 h-3" />
                </a>{" "}
                e conecte seus bancos via Open Finance.
              </li>
              <li>
                Crie uma aplicação em{" "}
                <a
                  href="https://dashboard.pluggy.ai"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline inline-flex items-center gap-0.5"
                >
                  dashboard.pluggy.ai <ExternalLink className="w-3 h-3" />
                </a>{" "}
                e copie <code className="font-mono">PLUGGY_CLIENT_ID</code> e{" "}
                <code className="font-mono">PLUGGY_CLIENT_SECRET</code> para o{" "}
                <code className="font-mono">/opt/finance-app/.env</code> da VPS (e recrie o
                container com <code className="font-mono">docker compose up -d</code>).
              </li>
              <li>Cole o <code className="font-mono">itemId</code> de cada banco abaixo.</li>
            </ol>
          </div>
        )}

        {/* Form para adicionar itemId */}
        <form onSubmit={handleAddItem} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={newItemId}
            onChange={(e) => setNewItemId(e.target.value)}
            disabled={!pluggyConfigured || addingItem}
            placeholder="Cole aqui o Item ID do Meu Pluggy (ex: 7b5e2c1a-...)"
            className="flex-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 font-mono"
          />
          <button
            type="submit"
            disabled={!pluggyConfigured || addingItem || !newItemId.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-zinc-100 hover:bg-white disabled:opacity-45 text-zinc-950 font-semibold text-xs px-4 py-2.5 transition cursor-pointer shrink-0"
          >
            {addingItem ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            Validar &amp; Buscar Contas
          </button>
        </form>

        {/* Contas descobertas de um Item para vincular aos Cartões */}
        {discoveredAccounts && (
          <div className="rounded-xl border border-emerald-500/30 bg-zinc-950 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-emerald-300">
                Contas encontradas em {discoveredAccounts.institutionName} (
                {discoveredAccounts.accounts.length})
              </div>
              <button
                type="button"
                onClick={() => setDiscoveredAccounts(null)}
                className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Fechar
              </button>
            </div>

            {discoveredAccounts.accounts.length === 0 ? (
              <p className="text-xs text-zinc-400">
                Nenhuma conta retornada ainda para este Item. Aguarde a Pluggy concluir a 1ª coleta
                e clique em &quot;Ver contas&quot;.
              </p>
            ) : (
              <div className="space-y-2">
                {discoveredAccounts.accounts.map((acc) => {
                  const linkedCard = cards.find((c) => c.pluggy_account_id === acc.id);
                  return (
                    <div
                      key={acc.id}
                      className="rounded-lg bg-zinc-900 border border-zinc-800 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="font-semibold text-zinc-100 flex items-center gap-1.5">
                          <CreditCard className="w-3.5 h-3.5 text-emerald-400" />
                          {acc.name}
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
                            {acc.type}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500">
                          ID: {acc.id} {acc.number ? `• Final ${acc.number.slice(-4)}` : ""}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <select
                          defaultValue={linkedCard?.id ?? ""}
                          onChange={(e) => {
                            if (e.target.value) {
                              handleLinkAccount(
                                e.target.value,
                                acc.id,
                                discoveredAccounts.itemId
                              );
                            }
                          }}
                          className="rounded-lg bg-zinc-950 border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-100"
                        >
                          <option value="">Vincular ao cartão...</option>
                          {cards.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Lista de Conexões Salvas */}
        {connections.length > 0 && (
          <div className="space-y-2">
            {connections.map((conn) => (
              <div
                key={conn.id}
                className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-zinc-100">{conn.institution_name}</div>
                  <div className="text-[11px] font-mono text-zinc-500 truncate">
                    Item: {conn.pluggy_item_id}
                    {conn.last_synced_at
                      ? ` • Última sync: ${new Date(conn.last_synced_at).toLocaleString("pt-BR")}`
                      : " • Ainda não sincronizado"}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!pluggyConfigured || loadingAccountsFor === conn.pluggy_item_id}
                    onClick={() => handleInspectConnection(conn)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 px-2.5 py-1.5 transition cursor-pointer"
                  >
                    {loadingAccountsFor === conn.pluggy_item_id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5" />
                    )}
                    Ver contas
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteConnection(conn)}
                    className="p-1.5 rounded-lg border border-zinc-800 text-zinc-400 hover:text-rose-400 cursor-pointer"
                    title="Remover conexão"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Cartões atualmente vinculados */}
        <div className="pt-3 border-t border-zinc-800 space-y-2">
          <div className="text-xs font-semibold text-zinc-300">
            Cartões vinculados ao Open Finance ({linkedCards.length} de {cards.length})
          </div>
          {linkedCards.length === 0 ? (
            <p className="text-xs text-zinc-500">
              Nenhum cartão vinculado ainda. Adicione um Item ID acima e escolha qual cartão do app
              corresponde a cada conta.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {linkedCards.map((card) => (
                <div
                  key={card.id}
                  className="rounded-xl bg-zinc-950 border border-emerald-500/25 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-zinc-100 truncate">{card.name}</div>
                    <div className="text-[11px] font-mono text-zinc-500 truncate">
                      Account: {card.pluggy_account_id}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleUnlinkCard(card.id)}
                    title="Desvincular conta Pluggy"
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 cursor-pointer shrink-0"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
