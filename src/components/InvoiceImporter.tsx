"use client";

import { useState } from "react";
import { Check, FileUp, Loader2, Sparkles, Trash2 } from "lucide-react";
import type { Card, ExtractedInvoiceItem, Person } from "@/types/database";
import { formatBRL, formatDateBR, getCurrentMonthISO } from "@/lib/finance";

interface InvoiceImporterProps {
  cards: Card[];
  people: Person[];
  onImported: () => Promise<void>;
}

interface ReviewRow extends ExtractedInvoiceItem {
  _id: string;
  selected: boolean;
  person_id: string;
  project_future: boolean;
}

export function InvoiceImporter({ cards, people, onImported }: InvoiceImporterProps) {
  const creditCards = cards.filter((c) => c.is_credit);
  const selfPerson = people.find((p) => p.is_self) ?? people[0];

  const [cardId, setCardId] = useState(creditCards[0]?.id ?? cards[0]?.id ?? "");
  const [dueMonth, setDueMonth] = useState(getCurrentMonthISO().slice(0, 7)); // YYYY-MM
  const [file, setFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [sourceType, setSourceType] = useState<"pdf" | "csv" | "ofx">("pdf");
  const [filename, setFilename] = useState("");
  const [rows, setRows] = useState<ReviewRow[]>([]);

  async function handleParse(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !cardId) return;
    setError(null);
    setSuccessMsg(null);
    setParsing(true);

    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("card_id", cardId);
      fd.append("due_month", `${dueMonth}-01`);

      const res = await fetch("/api/invoices/parse", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? "Erro ao ler fatura.");
      }

      const items = (json.items ?? []) as ExtractedInvoiceItem[];
      setSourceType(json.source_type);
      setFilename(json.filename);
      setRows(
        items.map((item, idx) => ({
          ...item,
          _id: `${idx}-${item.purchase_date}-${item.amount}`,
          // Desmarca automaticamente pagamentos da fatura anterior / estornos
          selected: !item.is_credit_or_payment && item.amount > 0,
          person_id: selfPerson?.id ?? "",
          project_future: item.installment_total > item.installment_number,
        }))
      );

      if (items.length === 0) {
        setError("Nenhum lançamento encontrado nesse arquivo.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao processar fatura.");
    } finally {
      setParsing(false);
    }
  }

  function updateRow(id: string, patch: Partial<ReviewRow>) {
    setRows((prev) => prev.map((r) => (r._id === id ? { ...r, ...patch } : r)));
  }

  function removeRow(id: string) {
    setRows((prev) => prev.filter((r) => r._id !== id));
  }

  const selectedRows = rows.filter((r) => r.selected);
  const selectedTotal = selectedRows.reduce((acc, r) => acc + Number(r.amount || 0), 0);

  async function handleCommit() {
    if (selectedRows.length === 0) return;
    setError(null);
    setCommitting(true);

    try {
      const res = await fetch("/api/invoices/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          card_id: cardId,
          due_month: `${dueMonth}-01`,
          filename,
          source_type: sourceType,
          items: selectedRows.map((r) => ({
            purchase_date: r.purchase_date,
            description: r.description,
            amount: Number(r.amount),
            installment_number: Number(r.installment_number),
            installment_total: Number(r.installment_total),
            person_id: r.person_id,
            project_future: r.project_future,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? "Erro ao importar lançamentos.");
      }

      setSuccessMsg(
        `Fatura importada! ${json.inserted_count} lançamento(s) gravado(s) (incluindo parcelas futuras projetadas).`
      );
      setRows([]);
      setFile(null);
      await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar fatura.");
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 sm:p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <FileUp className="w-4 h-4 text-emerald-400" />
            Leitor de Fatura do Cartão (PDF, CSV ou OFX)
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Ideal para cadastrar os valores iniciais da sua base! Se a fatura tiver parcelas em
            andamento (ex: 3/10), o app projeta automaticamente as parcelas restantes (4/10 a 10/10).
          </p>
        </div>

        <form onSubmit={handleParse} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="space-y-1 text-xs">
            <span className="text-zinc-400 block">Cartão da fatura</span>
            <select
              value={cardId}
              onChange={(e) => setCardId(e.target.value)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2.5 text-sm text-zinc-100"
            >
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (venc. dia {c.due_day})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-zinc-400 block">Mês de vencimento da fatura</span>
            <input
              type="month"
              value={dueMonth}
              onChange={(e) => setDueMonth(e.target.value)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2.5 text-sm text-zinc-100"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-zinc-400 block">Arquivo da fatura (PDF / CSV / OFX)</span>
            <input
              type="file"
              accept=".pdf,.csv,.ofx,application/pdf,text/csv"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-300 file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-800 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-zinc-100 hover:file:bg-zinc-700"
            />
          </label>

          <div className="sm:col-span-3 flex justify-end">
            <button
              type="submit"
              disabled={!file || !cardId || parsing}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm px-4 py-2.5 transition"
            >
              {parsing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {parsing ? "Lendo fatura..." : "Ler lançamentos da fatura"}
            </button>
          </div>
        </form>

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}
        {successMsg && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            {successMsg}
          </div>
        )}
      </div>

      {/* Tela de Triagem dos Itens Lidos */}
      {rows.length > 0 && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                Revisar e atribuir responsáveis ({selectedRows.length} de {rows.length} selecionados)
              </h3>
              <p className="text-xs text-zinc-400">
                Total selecionado nesta fatura:{" "}
                <strong className="text-emerald-400">{formatBRL(selectedTotal)}</strong>
              </p>
            </div>

            <button
              type="button"
              disabled={selectedRows.length === 0 || committing}
              onClick={handleCommit}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm px-4 py-2 transition"
            >
              {committing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              Importar {selectedRows.length} item(ns)
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[700px]">
              <thead>
                <tr className="border-b border-zinc-800 text-zinc-400">
                  <th className="py-2 pr-2 w-8">Usar</th>
                  <th className="py-2 px-2">Data</th>
                  <th className="py-2 px-2">Descrição</th>
                  <th className="py-2 px-2">Parcela</th>
                  <th className="py-2 px-2">Valor</th>
                  <th className="py-2 px-2">Responsável</th>
                  <th className="py-2 px-2">Projetar futuras?</th>
                  <th className="py-2 pl-2 w-8"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {rows.map((r) => {
                  const hasRemaining = r.installment_total > r.installment_number;
                  return (
                    <tr key={r._id} className={r.selected ? "" : "opacity-45"}>
                      <td className="py-2 pr-2">
                        <input
                          type="checkbox"
                          checked={r.selected}
                          onChange={(e) => updateRow(r._id, { selected: e.target.checked })}
                          className="accent-emerald-500 w-4 h-4"
                        />
                      </td>
                      <td className="py-2 px-2 font-mono text-zinc-300 whitespace-nowrap">
                        {formatDateBR(r.purchase_date)}
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          value={r.description}
                          onChange={(e) => updateRow(r._id, { description: e.target.value })}
                          className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-2 py-1 text-zinc-100"
                        />
                      </td>
                      <td className="py-2 px-2 font-mono text-zinc-300 whitespace-nowrap">
                        {r.installment_total > 1
                          ? `${r.installment_number}/${r.installment_total}`
                          : "Única"}
                      </td>
                      <td className="py-2 px-2 font-mono text-zinc-100 whitespace-nowrap">
                        {formatBRL(r.amount)}
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={r.person_id}
                          onChange={(e) => updateRow(r._id, { person_id: e.target.value })}
                          className="rounded-lg bg-zinc-950 border border-zinc-800 px-2 py-1 text-zinc-100"
                        >
                          {people.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-2 whitespace-nowrap">
                        {hasRemaining ? (
                          <label className="inline-flex items-center gap-1.5 text-emerald-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={r.project_future}
                              onChange={(e) =>
                                updateRow(r._id, { project_future: e.target.checked })
                              }
                              className="accent-emerald-500"
                            />
                            <span>
                              +{r.installment_total - r.installment_number}x futuras
                            </span>
                          </label>
                        ) : (
                          <span className="text-zinc-500">—</span>
                        )}
                      </td>
                      <td className="py-2 pl-2">
                        <button
                          type="button"
                          onClick={() => removeRow(r._id)}
                          className="text-zinc-500 hover:text-rose-400 p-1"
                          title="Remover linha"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
