"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, FileUp, Sparkles, Trash2, UploadCloud } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  formatBRL,
  formatDateBR,
  formatMonthLabelPT,
  getCurrentMonthISO,
} from "@/lib/finance";
import type { Card, ExtractedInvoiceItem, Person } from "@/types/database";

interface TriageItem extends ExtractedInvoiceItem {
  selected: boolean;
  person_id: string;
  project_future: boolean;
}

interface ImportBatchRow {
  id: string;
  filename: string;
  due_month: string;
  source_type: string;
  items_count: number;
  created_at: string;
  card: { name: string } | null;
}

export function InvoiceImporterClient({
  cards,
  people,
}: {
  cards: Card[];
  people: Person[];
}) {
  const creditCards = useMemo(() => cards.filter((c) => c.active), [cards]);
  const activePeople = useMemo(() => people.filter((p) => p.active), [people]);
  const selfPerson = useMemo(
    () => activePeople.find((p) => p.is_self) ?? activePeople[0],
    [activePeople]
  );

  const [cardId, setCardId] = useState(creditCards[0]?.id ?? "");
  const [dueMonth, setDueMonth] = useState(() => getCurrentMonthISO().slice(0, 7)); // YYYY-MM
  const [file, setFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [parsedMeta, setParsedMeta] = useState<{
    filename: string;
    sourceType: "pdf" | "csv" | "ofx";
    cardId: string;
    cardName: string;
    dueMonth: string;
  } | null>(null);
  const [items, setItems] = useState<TriageItem[]>([]);
  const [bulkPersonId, setBulkPersonId] = useState(selfPerson?.id ?? "");
  const [batches, setBatches] = useState<ImportBatchRow[]>([]);

  const loadBatches = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from("import_batches")
      .select("id, filename, due_month, source_type, items_count, created_at, card:cards(name)")
      .order("created_at", { ascending: false })
      .limit(10);
    setBatches((data ?? []) as unknown as ImportBatchRow[]);
  }, []);

  useEffect(() => {
    loadBatches();
  }, [loadBatches]);

  async function handleParse(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !cardId) return;
    setError(null);
    setSuccessMsg(null);
    setParsing(true);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("cardId", cardId);
      formData.append("dueMonth", `${dueMonth}-01`);

      const res = await fetch("/api/invoices/parse", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Erro ao ler fatura.");

      const defaultPersonId = selfPerson?.id ?? "";
      const triage: TriageItem[] = (data.items as ExtractedInvoiceItem[]).map((item) => ({
        ...item,
        selected: !item.is_credit_or_payment,
        person_id: defaultPersonId,
        project_future: item.installment_total > item.installment_number,
      }));

      setParsedMeta({
        filename: data.filename,
        sourceType: data.sourceType,
        cardId: data.cardId,
        cardName: data.cardName,
        dueMonth: data.dueMonth,
      });
      setItems(triage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao processar fatura.");
    } finally {
      setParsing(false);
    }
  }

  function applyBulkPerson() {
    if (!bulkPersonId) return;
    setItems((prev) =>
      prev.map((item) => (item.selected ? { ...item, person_id: bulkPersonId } : item))
    );
  }

  const summary = useMemo(() => {
    let selectedCount = 0;
    let totalAmount = 0;
    let totalRowsWithProjection = 0;

    for (const item of items) {
      if (!item.selected) continue;
      selectedCount++;
      totalAmount += item.amount;
      const remaining =
        item.project_future && item.installment_total > item.installment_number
          ? item.installment_total - item.installment_number + 1
          : 1;
      totalRowsWithProjection += remaining;
    }

    return { selectedCount, totalAmount, totalRowsWithProjection };
  }, [items]);

  async function handleCommit() {
    if (!parsedMeta) return;
    const selectedItems = items.filter((i) => i.selected);
    if (selectedItems.length === 0) {
      setError("Marque pelo menos um item para importar.");
      return;
    }

    setError(null);
    setCommitting(true);
    try {
      const res = await fetch("/api/invoices/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cardId: parsedMeta.cardId,
          dueMonth: parsedMeta.dueMonth,
          filename: parsedMeta.filename,
          sourceType: parsedMeta.sourceType,
          items: selectedItems.map((i) => ({
            purchase_date: i.purchase_date,
            description: i.description,
            amount: i.amount,
            installment_number: i.installment_number,
            installment_total: i.installment_total,
            person_id: i.person_id,
            project_future: i.project_future,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Erro ao salvar fatura.");

      setSuccessMsg(
        `Fatura importada! ${data.importedRows} lançamentos gravados (incluindo parcelas futuras projetadas).`
      );
      setItems([]);
      setParsedMeta(null);
      setFile(null);
      loadBatches();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao importar.");
    } finally {
      setCommitting(false);
    }
  }

  async function handleUndoBatch(batchId: string) {
    if (
      !confirm(
        "Desfazer esta importação? Todos os lançamentos criados por este lote (incluindo parcelas projetadas) serão excluídos."
      )
    ) {
      return;
    }
    const supabase = createClient();
    const { error: delErr } = await supabase.from("import_batches").delete().eq("id", batchId);
    if (!delErr) {
      setBatches((prev) => prev.filter((b) => b.id !== batchId));
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg sm:text-xl font-semibold text-zinc-100">
          Leitor de Fatura de Cartão
        </h1>
        <p className="text-xs text-zinc-400">
          Envie o PDF, CSV, OFX ou foto da fatura para cadastrar os valores iniciais e projetar
          parcelas em andamento automaticamente.
        </p>
      </div>

      {/* Formulário de Upload */}
      <form
        onSubmit={handleParse}
        className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-zinc-400">Cartão da Fatura</span>
            <select
              value={cardId}
              onChange={(e) => setCardId(e.target.value)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2.5 text-sm text-zinc-100"
            >
              {creditCards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-zinc-400">Mês de Vencimento da Fatura</span>
            <input
              type="month"
              value={dueMonth}
              onChange={(e) => setDueMonth(e.target.value)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2.5 text-sm text-zinc-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-zinc-400">Arquivo (PDF, CSV, OFX ou Imagem)</span>
            <input
              type="file"
              accept=".pdf,.csv,.ofx,.qfx,image/*"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-300 file:mr-2 file:rounded-lg file:border-0 file:bg-zinc-800 file:px-2.5 file:py-1 file:text-xs file:text-zinc-200"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 text-xs text-zinc-400">
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
            PDF/Imagem são lidos via Gemini 2.5 Flash • CSV/OFX são lidos localmente sem IA
          </div>
          <button
            type="submit"
            disabled={parsing || !file || !cardId}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold px-4 py-2 text-sm transition cursor-pointer"
          >
            <UploadCloud className="w-4 h-4" />
            {parsing ? "Lendo fatura..." : "Extrair lançamentos"}
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300">
          {error}
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-300">
          {successMsg}
        </div>
      )}

      {/* Tabela de Triagem antes de importar */}
      {parsedMeta && items.length > 0 && (
        <section className="rounded-2xl bg-zinc-900 border border-emerald-500/30 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Triagem — {parsedMeta.cardName} ({formatMonthLabelPT(parsedMeta.dueMonth)})
              </h2>
              <p className="text-xs text-zinc-400">
                {summary.selectedCount} selecionados ({formatBRL(summary.totalAmount)}) •{" "}
                {summary.totalRowsWithProjection} linhas serão criadas com parcelas futuras
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={bulkPersonId}
                onChange={(e) => setBulkPersonId(e.target.value)}
                className="rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200"
              >
                {activePeople.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={applyBulkPerson}
                className="text-xs px-2.5 py-1.5 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
              >
                Aplicar a todos
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-zinc-400 border-b border-zinc-800">
                <tr>
                  <th className="py-2 pr-2">
                    <input
                      type="checkbox"
                      checked={items.every((i) => i.selected)}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((i) => ({ ...i, selected: e.target.checked }))
                        )
                      }
                    />
                  </th>
                  <th className="py-2 pr-3">Data</th>
                  <th className="py-2 pr-3">Descrição</th>
                  <th className="py-2 pr-3">Parcela</th>
                  <th className="py-2 pr-3">Projetar futuras?</th>
                  <th className="py-2 pr-3">Dono</th>
                  <th className="py-2 text-right">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {items.map((item, idx) => {
                  const hasRemaining = item.installment_total > item.installment_number;
                  return (
                    <tr
                      key={idx}
                      className={item.selected ? "hover:bg-zinc-800/30" : "opacity-45"}
                    >
                      <td className="py-2 pr-2">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, selected: e.target.checked } : row
                              )
                            )
                          }
                        />
                      </td>
                      <td className="py-2 pr-3 text-zinc-400 whitespace-nowrap">
                        {formatDateBR(item.purchase_date)}
                      </td>
                      <td className="py-2 pr-3 font-medium text-zinc-100">
                        {item.description}
                        {item.is_credit_or_payment && (
                          <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                            Crédito/Pgto
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap font-mono text-zinc-300">
                        {item.installment_total > 1
                          ? `${item.installment_number}/${item.installment_total}`
                          : "Única"}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {hasRemaining ? (
                          <label className="inline-flex items-center gap-1.5 text-emerald-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={item.project_future}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, project_future: e.target.checked }
                                      : row
                                  )
                                )
                              }
                            />
                            +{item.installment_total - item.installment_number} meses
                          </label>
                        ) : (
                          <span className="text-zinc-600">—</span>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <select
                          value={item.person_id}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, person_id: e.target.value } : row
                              )
                            )
                          }
                          className="rounded-lg bg-zinc-950 border border-zinc-800 px-2 py-1 text-xs text-zinc-200"
                        >
                          {activePeople.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 text-right font-semibold tabular-nums text-zinc-100 whitespace-nowrap">
                        {formatBRL(item.amount)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end pt-2 border-t border-zinc-800">
            <button
              type="button"
              onClick={handleCommit}
              disabled={committing || summary.selectedCount === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold px-4 py-2 text-sm transition cursor-pointer"
            >
              <Check className="w-4 h-4" />
              {committing
                ? "Importando..."
                : `Importar ${summary.totalRowsWithProjection} lançamentos`}
            </button>
          </div>
        </section>
      )}

      {/* Histórico de Lotes Importados (com botão Desfazer) */}
      <section className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2">
          <FileUp className="w-4 h-4 text-zinc-400" />
          <h2 className="text-sm font-semibold text-zinc-200">
            Últimas faturas importadas
          </h2>
        </div>
        {batches.length === 0 ? (
          <p className="text-xs text-zinc-500">Nenhuma fatura importada ainda.</p>
        ) : (
          <div className="divide-y divide-zinc-800/70">
            {batches.map((b) => (
              <div
                key={b.id}
                className="py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-zinc-200 truncate">
                    {b.filename}{" "}
                    <span className="text-zinc-500 font-normal">
                      ({b.source_type.toUpperCase()})
                    </span>
                  </div>
                  <div className="text-zinc-500">
                    {b.card?.name ?? "Cartão"} • {formatMonthLabelPT(b.due_month)} •{" "}
                    {b.items_count} itens base
                  </div>
                </div>
                <button
                  onClick={() => handleUndoBatch(b.id)}
                  className="shrink-0 inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300 px-2.5 py-1 rounded-lg border border-red-500/20 bg-red-500/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Desfazer
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
