"use client";

import { useState } from "react";
import { CreditCard, KeyRound, Plus, Save, ShieldCheck, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { Card, Person, Profile } from "@/types/database";

interface SettingsPanelProps {
  userId: string;
  profile: Profile | null;
  cards: Card[];
  people: Person[];
  onRefresh: () => Promise<void>;
}

export function SettingsPanel({
  userId,
  profile,
  cards,
  people,
  onRefresh,
}: SettingsPanelProps) {
  const [pixKey, setPixKey] = useState(profile?.pix_key ?? "");
  const [defaultAlertDays, setDefaultAlertDays] = useState(profile?.default_alert_days ?? 3);
  const [savingProfile, setSavingProfile] = useState(false);

  // Novo cartão (ex: Bradesco)
  const [newCardName, setNewCardName] = useState("");
  const [newCardDueDay, setNewCardDueDay] = useState(10);
  const [newCardClosingDays, setNewCardClosingDays] = useState(7);
  const [newCardIsCredit, setNewCardIsCredit] = useState(true);

  // Novo responsável
  const [newPersonName, setNewPersonName] = useState("");
  const [newPersonPhone, setNewPersonPhone] = useState("");
  const [newPersonAlertDays, setNewPersonAlertDays] = useState(3);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  function notify(msg: string) {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(null), 3000);
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from("profiles").upsert({
        id: userId,
        pix_key: pixKey.trim(),
        default_alert_days: defaultAlertDays,
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      await onRefresh();
      notify("Configurações do titular salvas!");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao salvar perfil.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function addCard(e: React.FormEvent) {
    e.preventDefault();
    if (!newCardName.trim()) return;
    const supabase = createClient();
    const { error } = await supabase.from("cards").insert({
      user_id: userId,
      name: newCardName.trim(),
      bank_name: newCardName.trim(),
      due_day: newCardDueDay,
      closing_days_before: newCardClosingDays,
      is_credit: newCardIsCredit,
    });
    if (error) {
      notify(`Erro ao criar cartão: ${error.message}`);
      return;
    }
    setNewCardName("");
    await onRefresh();
    notify("Cartão adicionado!");
  }

  async function updateCardRule(card: Card, dueDay: number, closingDays: number) {
    const supabase = createClient();
    await supabase
      .from("cards")
      .update({ due_day: dueDay, closing_days_before: closingDays })
      .eq("id", card.id);
    await onRefresh();
    notify(`Regra do cartão ${card.name} atualizada!`);
  }

  async function addPerson(e: React.FormEvent) {
    e.preventDefault();
    if (!newPersonName.trim()) return;
    const supabase = createClient();
    const { error } = await supabase.from("people").insert({
      user_id: userId,
      name: newPersonName.trim(),
      whatsapp_phone: newPersonPhone.trim(),
      alert_days_before: newPersonAlertDays,
      is_self: false,
    });
    if (error) {
      notify(`Erro ao adicionar responsável: ${error.message}`);
      return;
    }
    setNewPersonName("");
    setNewPersonPhone("");
    await onRefresh();
    notify("Responsável adicionado!");
  }

  async function updatePersonContact(person: Person, whatsappPhone: string, alertDays: number) {
    const supabase = createClient();
    await supabase
      .from("people")
      .update({ whatsapp_phone: whatsappPhone.trim(), alert_days_before: alertDays })
      .eq("id", person.id);
    await onRefresh();
    notify(`Dados de ${person.name} salvos!`);
  }

  return (
    <div className="space-y-6">
      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Perfil / Chave Pix */}
      <form
        onSubmit={saveProfile}
        className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 sm:p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-zinc-100">Chave Pix & Alertas Padrão</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <label className="sm:col-span-2 space-y-1">
            <span className="text-zinc-400 block">
              Sua Chave Pix (inserida automaticamente na mensagem de cobrança do WhatsApp)
            </span>
            <input
              type="text"
              value={pixKey}
              onChange={(e) => setPixKey(e.target.value)}
              placeholder="Ex: seu@email.com ou CPF ou chave aleatória"
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400 block">Alertar quantos dias antes</span>
            <input
              type="number"
              min={0}
              max={30}
              value={defaultAlertDays}
              onChange={(e) => setDefaultAlertDays(Number(e.target.value) || 0)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100"
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={savingProfile}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs px-4 py-2 transition"
        >
          <Save className="w-3.5 h-3.5" />
          {savingProfile ? "Salvando..." : "Salvar"}
        </button>
      </form>

      {/* Cartões */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Cartões & Regras de Fechamento ({cards.length})
            </h2>
          </div>
          <span className="text-xs text-zinc-400">
            Fechamento = Dia de Vencimento − Dias antes do Fechamento
          </span>
        </div>

        <div className="space-y-2">
          {cards.map((card) => (
            <CardRow key={card.id} card={card} onSave={updateCardRule} />
          ))}
        </div>

        <form
          onSubmit={addCard}
          className="pt-3 border-t border-zinc-800 grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs items-end"
        >
          <label className="sm:col-span-2 space-y-1">
            <span className="text-zinc-400 block">Novo cartão (ex: Bradesco)</span>
            <input
              type="text"
              value={newCardName}
              onChange={(e) => setNewCardName(e.target.value)}
              placeholder="Nome do cartão"
              className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400 block">Dia venc.</span>
            <input
              type="number"
              min={1}
              max={31}
              value={newCardDueDay}
              onChange={(e) => setNewCardDueDay(Number(e.target.value) || 10)}
              className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400 block">Dias p/ fechar</span>
            <input
              type="number"
              min={0}
              max={30}
              value={newCardClosingDays}
              onChange={(e) => setNewCardClosingDays(Number(e.target.value) || 7)}
              className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100"
            />
          </label>
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-zinc-300">
              <input
                type="checkbox"
                checked={newCardIsCredit}
                onChange={(e) => setNewCardIsCredit(e.target.checked)}
                className="accent-emerald-500"
              />
              Crédito
            </label>
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold py-2 px-3 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </div>
        </form>
      </section>

      {/* Responsáveis */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-zinc-100">
            Responsáveis & WhatsApp ({people.length})
          </h2>
        </div>

        <div className="space-y-2">
          {people.map((person) => (
            <PersonRow key={person.id} person={person} onSave={updatePersonContact} />
          ))}
        </div>

        <form
          onSubmit={addPerson}
          className="pt-3 border-t border-zinc-800 grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs items-end"
        >
          <label className="space-y-1">
            <span className="text-zinc-400 block">Nome</span>
            <input
              type="text"
              value={newPersonName}
              onChange={(e) => setNewPersonName(e.target.value)}
              placeholder="Ex: Maria"
              className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400 block">WhatsApp (com DDD)</span>
            <input
              type="text"
              value={newPersonPhone}
              onChange={(e) => setNewPersonPhone(e.target.value)}
              placeholder="81999991234"
              className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400 block">Alertar (dias antes)</span>
            <input
              type="number"
              min={0}
              max={30}
              value={newPersonAlertDays}
              onChange={(e) => setNewPersonAlertDays(Number(e.target.value) || 3)}
              className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100"
            />
          </label>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold py-2 px-3 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            Adicionar
          </button>
        </form>
      </section>

      {/* Info de Fase 2 & Segurança */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-2 text-xs text-zinc-400">
        <div className="flex items-center gap-2 text-zinc-200 font-semibold">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          Fase 2 preparada: Open Finance (Meu Pluggy) & Telegram Seguro
        </div>
        <p>
          O banco de dados já conta com <code className="text-zinc-200">pluggy_account_id</code>{" "}
          nos cartões e <code className="text-zinc-200">external_id</code> nos lançamentos para
          sincronizar automaticamente seus 5 bancos (Itaú, Santander, Nubank, Sam&apos;s e Mercado
          Pago) sem duplicar compras.
        </p>
      </section>
    </div>
  );
}

function CardRow({
  card,
  onSave,
}: {
  card: Card;
  onSave: (card: Card, dueDay: number, closingDays: number) => Promise<void>;
}) {
  const [dueDay, setDueDay] = useState(card.due_day);
  const [closingDays, setClosingDays] = useState(card.closing_days_before);
  const dirty = dueDay !== card.due_day || closingDays !== card.closing_days_before;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-950 border border-zinc-800/80 px-3 py-2 text-xs">
      <div className="font-medium text-zinc-200 min-w-[140px]">
        {card.name}{" "}
        {!card.is_credit && <span className="text-zinc-500">(à vista)</span>}
      </div>
      {card.is_credit ? (
        <div className="flex items-center gap-2 flex-wrap">
          <label className="flex items-center gap-1.5 text-zinc-400">
            Venc. dia
            <input
              type="number"
              min={1}
              max={31}
              value={dueDay}
              onChange={(e) => setDueDay(Number(e.target.value) || 1)}
              className="w-16 rounded-md bg-zinc-900 border border-zinc-800 px-2 py-1 text-zinc-100 text-center"
            />
          </label>
          <label className="flex items-center gap-1.5 text-zinc-400">
            Fecha antes (dias)
            <input
              type="number"
              min={0}
              max={30}
              value={closingDays}
              onChange={(e) => setClosingDays(Number(e.target.value) || 0)}
              className="w-16 rounded-md bg-zinc-900 border border-zinc-800 px-2 py-1 text-zinc-100 text-center"
            />
          </label>
          {dirty && (
            <button
              type="button"
              onClick={() => onSave(card, dueDay, closingDays)}
              className="rounded-md bg-emerald-500 text-zinc-950 font-semibold px-2.5 py-1"
            >
              Salvar
            </button>
          )}
        </div>
      ) : (
        <span className="text-zinc-500">Entra no próprio mês da compra</span>
      )}
    </div>
  );
}

function PersonRow({
  person,
  onSave,
}: {
  person: Person;
  onSave: (person: Person, phone: string, alertDays: number) => Promise<void>;
}) {
  const [phone, setPhone] = useState(person.whatsapp_phone ?? "");
  const [alertDays, setAlertDays] = useState(person.alert_days_before ?? 3);
  const dirty =
    phone !== (person.whatsapp_phone ?? "") || alertDays !== (person.alert_days_before ?? 3);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-950 border border-zinc-800/80 px-3 py-2 text-xs">
      <div className="font-medium text-zinc-200 min-w-[120px]">
        {person.name}{" "}
        {person.is_self && <span className="text-emerald-400 text-[11px]">(Titular)</span>}
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <input
          type="text"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="WhatsApp (DDD + número)"
          className="w-44 rounded-md bg-zinc-900 border border-zinc-800 px-2 py-1 text-zinc-100"
        />
        <label className="flex items-center gap-1 text-zinc-400">
          Alerta
          <input
            type="number"
            min={0}
            max={30}
            value={alertDays}
            onChange={(e) => setAlertDays(Number(e.target.value) || 0)}
            className="w-14 rounded-md bg-zinc-900 border border-zinc-800 px-1.5 py-1 text-zinc-100 text-center"
          />
          d
        </label>
        {dirty && (
          <button
            type="button"
            onClick={() => onSave(person, phone, alertDays)}
            className="rounded-md bg-emerald-500 text-zinc-950 font-semibold px-2.5 py-1"
          >
            Salvar
          </button>
        )}
      </div>
    </div>
  );
}
