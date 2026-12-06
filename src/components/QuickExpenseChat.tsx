"use client";

import { useMemo, useState } from "react";
import { Check, PlusCircle, Send, Sparkles, X } from "lucide-react";
import {
  buildInstallmentPlan,
  formatBRL,
  formatMonthLabelPT,
} from "@/lib/finance";
import type { Card, ExtractedExpense, Person } from "@/types/database";

interface ParseResponse {
  extracted: ExtractedExpense;
  matchedCardId: string | null;
  suggestedNewCardName: string | null;
  matchedPersonId: string;
}

export function QuickExpenseChat({
  cards,
  people,
  onSaved,
}: {
  cards: Card[];
  people: Person[];
  onSaved: () => void;
}) {
  const [text, setText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Estado do preview editável antes de confirmar
  const [draft, setDraft] = useState<{
    purchase_date: string;
    description: string;
    total_amount: string;
    installments: number;
    card_id: string; // "__new__" quando for criar cartão novo
    new_card_name: string;
    new_card_due_day: number;
    new_card_closing_days: number;
    person_id: string;
  } | null>(null);

  const activeCards = useMemo(() => cards.filter((c) => c.active), [cards]);
  const activePeople = useMemo(() => people.filter((p) => p.active), [people]);

  const previewPlan = useMemo(() => {
    if (!draft) return [];
    const total = Number(draft.total_amount);
    if (!Number.isFinite(total) || total <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(draft.purchase_date)) {
      return [];
    }

    const card =
      draft.card_id === "__new__"
        ? {
            due_day: draft.new_card_due_day,
            closing_days_before: draft.new_card_closing_days,
            is_credit: true,
          }
        : activeCards.find((c) => c.id === draft.card_id) ?? null;

    return buildInstallmentPlan({
      purchaseDate: draft.purchase_date,
      totalAmount: total,
      installments: draft.installments,
      cardRule: card
        ? {
            due_day: card.due_day,
            closing_days_before: card.closing_days_before,
            is_credit: card.is_credit,
          }
        : null,
    });
  }, [draft, activeCards]);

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
      const data = (await res.json()) as ParseResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "Erro ao interpretar mensagem.");
      }

      const isNewCard = !data.matchedCardId && Boolean(data.suggestedNewCardName);
      setDraft({
        purchase_date: data.extracted.purchase_date,
        description: data.extracted.description,
        total_amount: String(data.extracted.total_amount),
        installments: data.extracted.installments,
        card_id: isNewCard
          ? "__new__"
          : data.matchedCardId ?? activeCards[0]?.id ?? "",
        new_card_name: data.suggestedNewCardName ?? "",
        new_card_due_day: 10,
        new_card_closing_days: 7,
        person_id: data.matchedPersonId,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao processar texto.");
    } finally {
      setParsing(false);
    }
  }

  async function handleCommit() {
    if (!draft) return;
    setError(null);
    setSaving(true);

    try {
      const payload = {
        purchase_date: draft.purchase_date,
        description: draft.description,
        total_amount: Number(draft.total_amount),
        installments: draft.installments,
        card_id: draft.card_id === "__new__" ? null : draft.card_id,
        new_card:
          draft.card_id === "__new__"
            ? {
                name: draft.new_card_name,
                due_day: draft.new_card_due_day,
                closing_days_before: draft.new_card_closing_days,
                is_credit: true,
              }
            : undefined,
        person_id: draft.person_id,
        source: "web_text" as const,
      };

      const res = await fetch("/api/expenses/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? "Erro ao salvar lançamento.");
      }

      setDraft(null);
      setText("");
      setSuccessMsg(
        `Registrado! ${data.insertedCount} ${
          data.insertedCount > 1 ? "parcelas lançadas" : "lançamento salvo"
        }.`
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 sm:p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-zinc-100">
            Lançamento rápido por texto
          </h2>
        </div>
        <span className="text-[11px] text-zinc-500">
          IA extrai • Python/TS calcula parcelas e fatura
        </span>
      </div>

      <form onSubmit={handleParse} className="flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder='Ex: "Farmácia 180 em 3x no Nubank pro Lucas" ou "Uber 42 no Bradesco"'
          className="flex-1 min-w-0 rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500"
        />
        <button
          type="submit"
          disabled={parsing || !text.trim()}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold px-4 py-2.5 text-sm transition cursor-pointer"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">{parsing ? "Lendo..." : "Interpretar"}</span>
        </button>
      </form>

      {error && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-300 flex items-center justify-between">
          <span>{successMsg}</span>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-400 hover:text-emerald-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Preview Editável antes de gravar */}
      {draft && (
        <div className="rounded-xl bg-zinc-950 border border-emerald-500/40 p-4 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Conferir antes de salvar
            </span>
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="text-xs text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" /> Cancelar
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-zinc-400">Descrição</span>
              <input
                type="text"
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400">Valor total (R$)</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={draft.total_amount}
                onChange={(e) => setDraft({ ...draft, total_amount: e.target.value })}
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400">Parcelas</span>
              <input
                type="number"
                min="1"
                max="60"
                value={draft.installments}
                onChange={(e) =>
                  setDraft({ ...draft, installments: Math.max(1, Number(e.target.value) || 1) })
                }
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400">Data da compra</span>
              <input
                type="date"
                value={draft.purchase_date}
                onChange={(e) => setDraft({ ...draft, purchase_date: e.target.value })}
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400">Cartão / Meio</span>
              <select
                value={draft.card_id}
                onChange={(e) => setDraft({ ...draft, card_id: e.target.value })}
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              >
                {activeCards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="__new__">
                  + Criar novo cartão{draft.new_card_name ? ` (${draft.new_card_name})` : "..."}
                </option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400">Dono do valor (Responsável)</span>
              <select
                value={draft.person_id}
                onChange={(e) => setDraft({ ...draft, person_id: e.target.value })}
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-sm text-zinc-100"
              >
                {activePeople.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {draft.card_id === "__new__" && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 space-y-2">
              <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                <PlusCircle className="w-4 h-4" />
                Cadastrar novo cartão automaticamente ao salvar
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-zinc-300">Nome do cartão</span>
                  <input
                    type="text"
                    value={draft.new_card_name}
                    onChange={(e) => setDraft({ ...draft, new_card_name: e.target.value })}
                    placeholder="Ex: Bradesco"
                    className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-sm text-zinc-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-300">Dia de vencimento</span>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    value={draft.new_card_due_day}
                    onChange={(e) =>
                      setDraft({ ...draft, new_card_due_day: Number(e.target.value) || 10 })
                    }
                    className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-sm text-zinc-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-300">Dias antes p/ fechar</span>
                  <input
                    type="number"
                    min="0"
                    max="30"
                    value={draft.new_card_closing_days}
                    onChange={(e) =>
                      setDraft({ ...draft, new_card_closing_days: Number(e.target.value) || 7 })
                    }
                    className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-sm text-zinc-100"
                  />
                </label>
              </div>
            </div>
          )}

          {previewPlan.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs text-zinc-400">
                Parcelas calculadas ({previewPlan.length}x):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {previewPlan.slice(0, 6).map((p) => (
                  <span
                    key={p.installment_number}
                    className="text-xs px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300"
                  >
                    <strong className="text-zinc-100">{p.installment_label}</strong> •{" "}
                    {formatMonthLabelPT(p.due_month)} • {formatBRL(p.amount)}
                  </span>
                ))}
                {previewPlan.length > 6 && (
                  <span className="text-xs px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-400">
                    +{previewPlan.length - 6} parcelas...
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleCommit}
              disabled={saving || previewPlan.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold px-4 py-2 text-sm transition cursor-pointer"
            >
              <Check className="w-4 h-4" />
              {saving ? "Salvando..." : "Confirmar lançamento"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
