"use client";

import { useState } from "react";
import { Check, Loader2, PlusCircle, Send, Sparkles, X } from "lucide-react";
import type { Card, ExtractedExpense, Person } from "@/types/database";
import {
  buildInstallmentPlan,
  formatBRL,
  formatMonthLabelPT,
  type PlannedInstallment,
} from "@/lib/finance";

interface QuickTextEntryProps {
  cards: Card[];
  people: Person[];
  onSaved: () => Promise<void>;
}

interface PreviewState {
  description: string;
  purchase_date: string;
  total_amount: number;
  installments: number;
  card_id: string | null;
  new_card_name: string | null;
  new_card_due_day: number;
  new_card_closing_days: number;
  person_id: string;
}

export function QuickTextEntry({ cards, people, onSaved }: QuickTextEntryProps) {
  const [text, setText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);

  async function handleParse(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setError(null);
    setSuccessMsg(null);
    setParsing(true);

    try {
      const res = await fetch("/api/expenses/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? "Erro ao interpretar mensagem.");
      }

      const ext = json.extracted as ExtractedExpense;
      setPreview({
        description: ext.description,
        purchase_date: ext.purchase_date,
        total_amount: ext.total_amount,
        installments: ext.installments,
        card_id: json.matched_card_id,
        new_card_name: json.new_card_name,
        new_card_due_day: 10,
        new_card_closing_days: 7,
        person_id: json.matched_person_id,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao interpretar.");
    } finally {
      setParsing(false);
    }
  }

  function computeLivePlan(p: PreviewState): PlannedInstallment[] {
    const selectedCard = cards.find((c) => c.id === p.card_id);
    const rule = selectedCard
      ? {
          closing_days_before: selectedCard.closing_days_before,
          due_day: selectedCard.due_day,
          is_credit: selectedCard.is_credit,
        }
      : {
          closing_days_before: p.new_card_closing_days,
          due_day: p.new_card_due_day,
          is_credit: true,
        };
    try {
      return buildInstallmentPlan({
        purchaseDate: p.purchase_date,
        totalAmount: Number(p.total_amount) || 0,
        installments: Math.max(1, Number(p.installments) || 1),
        cardRule: rule,
      });
    } catch {
      return [];
    }
  }

  async function handleCommit() {
    if (!preview) return;
    setError(null);
    setSaving(true);
    try {
      const res = await fetch("/api/expenses/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: preview.description,
          purchase_date: preview.purchase_date,
          total_amount: Number(preview.total_amount),
          installments: Number(preview.installments),
          card_id: preview.card_id,
          new_card_name: preview.card_id ? null : preview.new_card_name,
          new_card_due_day: preview.new_card_due_day,
          new_card_closing_days: preview.new_card_closing_days,
          person_id: preview.person_id,
          source: "web_text",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? "Erro ao salvar lançamento.");
      }

      setSuccessMsg(
        `Registrado! ${json.inserted_count} parcela(s) salva(s) em ${json.card.name}.`
      );
      setPreview(null);
      setText("");
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar.");
    } finally {
      setSaving(false);
    }
  }

  const livePlan = preview ? computeLivePlan(preview) : [];

  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-zinc-100">Lançamento Rápido por Texto</h2>
        </div>
        <span className="text-xs text-zinc-400 hidden sm:inline">
          Ex: &quot;Farmácia 180 em 3x no Nubank pro Lucas&quot; ou &quot;Restaurante 95 no Bradesco&quot;
        </span>
      </div>

      <form onSubmit={handleParse} className="flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Digite seu gasto como no Telegram..."
          disabled={parsing || saving}
          className="flex-1 min-w-0 rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
        />
        <button
          type="submit"
          disabled={parsing || saving || !text.trim()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm px-4 py-2.5 transition shrink-0"
        >
          {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          <span className="hidden sm:inline">{parsing ? "Lendo..." : "Interpretar"}</span>
        </button>
      </form>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300 flex items-center justify-between">
          <span>{successMsg}</span>
          <button onClick={() => setSuccessMsg(null)} className="text-emerald-300/70 hover:text-emerald-200">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {preview && (
        <div className="rounded-xl border border-emerald-500/30 bg-zinc-950/90 p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Confira antes de gravar
            </span>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="text-xs text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" /> Cancelar
            </button>
          </div>

          {!preview.card_id && preview.new_card_name && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-2">
              <div className="flex items-center gap-1.5 font-semibold">
                <PlusCircle className="w-4 h-4 shrink-0" />
                Novo cartão detectado: &quot;{preview.new_card_name}&quot; será cadastrado automaticamente!
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-amber-200/80 block">Dia de vencimento</span>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={preview.new_card_due_day}
                    onChange={(e) =>
                      setPreview({ ...preview, new_card_due_day: Number(e.target.value) || 10 })
                    }
                    className="w-full rounded-lg bg-zinc-900 border border-amber-500/30 px-2.5 py-1.5 text-zinc-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-amber-200/80 block">Dias antes do fechamento</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={preview.new_card_closing_days}
                    onChange={(e) =>
                      setPreview({ ...preview, new_card_closing_days: Number(e.target.value) || 7 })
                    }
                    className="w-full rounded-lg bg-zinc-900 border border-amber-500/30 px-2.5 py-1.5 text-zinc-100"
                  />
                </label>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-zinc-400 block">Descrição</span>
              <input
                type="text"
                value={preview.description}
                onChange={(e) => setPreview({ ...preview, description: e.target.value })}
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Valor total (R$)</span>
              <input
                type="number"
                step="0.01"
                value={preview.total_amount}
                onChange={(e) =>
                  setPreview({ ...preview, total_amount: Number(e.target.value) || 0 })
                }
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Parcelas</span>
              <input
                type="number"
                min={1}
                max={60}
                value={preview.installments}
                onChange={(e) =>
                  setPreview({ ...preview, installments: Math.max(1, Number(e.target.value) || 1) })
                }
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Data da compra</span>
              <input
                type="date"
                value={preview.purchase_date}
                onChange={(e) => setPreview({ ...preview, purchase_date: e.target.value })}
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Cartão / Meio</span>
              <select
                value={preview.card_id ?? "__new__"}
                onChange={(e) => {
                  const val = e.target.value;
                  setPreview({
                    ...preview,
                    card_id: val === "__new__" ? null : val,
                  });
                }}
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              >
                {preview.new_card_name && (
                  <option value="__new__">+ Criar cartão: {preview.new_card_name}</option>
                )}
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Responsável (quem paga)</span>
              <select
                value={preview.person_id}
                onChange={(e) => setPreview({ ...preview, person_id: e.target.value })}
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              >
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {livePlan.length > 0 && (
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3 space-y-1.5">
              <div className="text-xs font-medium text-zinc-400">
                Previsão determinística das faturas ({livePlan.length}x):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {livePlan.slice(0, 12).map((inst) => (
                  <span
                    key={inst.installment_number}
                    className="text-xs px-2 py-1 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-200 font-mono"
                  >
                    {inst.installment_label} • {formatMonthLabelPT(inst.due_month).slice(0, 3)}/
                    {inst.due_month.slice(2, 4)} • {formatBRL(inst.amount)}
                  </span>
                ))}
                {livePlan.length > 12 && (
                  <span className="text-xs px-2 py-1 text-zinc-400">
                    +{livePlan.length - 12} parcelas...
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={handleCommit}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm px-4 py-2 transition"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              Confirmar e Salvar
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
