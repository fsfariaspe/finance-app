"use client";

import { useState } from "react";
import { AlertCircle, Plus, Save, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { Card, Person, Profile } from "@/types/database";

export function SettingsClient({
  userId,
  initialProfile,
  initialCards,
  initialPeople,
}: {
  userId: string;
  initialProfile: Profile | null;
  initialCards: Card[];
  initialPeople: Person[];
}) {
  const [pixKey, setPixKey] = useState(initialProfile?.pix_key ?? "");
  const [defaultAlertDays, setDefaultAlertDays] = useState(
    initialProfile?.default_alert_days ?? 3
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [addingCard, setAddingCard] = useState(false);
  const [addingPerson, setAddingPerson] = useState(false);

  const [cards, setCards] = useState<Card[]>(initialCards);
  const [newCard, setNewCard] = useState({
    name: "",
    due_day: 10,
    closing_days_before: 7,
    is_credit: true,
  });

  const [people, setPeople] = useState<Person[]>(initialPeople);
  const [newPerson, setNewPerson] = useState({
    name: "",
    whatsapp_phone: "",
    alert_days_before: 3,
  });

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSavingProfile(true);
    const supabase = createClient();
    const { error } = await supabase.from("profiles").upsert({
      id: userId,
      pix_key: pixKey.trim(),
      default_alert_days: defaultAlertDays,
      updated_at: new Date().toISOString(),
    });
    setSavingProfile(false);
    if (error) {
      setErrorMsg(`Erro ao salvar perfil: ${error.message}`);
      return;
    }
    setProfileSaved(true);
    setTimeout(() => setProfileSaved(false), 2500);
  }

  async function addCard(e: React.FormEvent) {
    e.preventDefault();
    if (!newCard.name.trim()) return;
    setErrorMsg(null);
    setAddingCard(true);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("cards")
      .insert({
        user_id: userId,
        name: newCard.name.trim(),
        bank_name: newCard.name.trim(),
        due_day: newCard.due_day,
        closing_days_before: newCard.closing_days_before,
        is_credit: newCard.is_credit,
      })
      .select("*")
      .single();

    setAddingCard(false);
    if (error) {
      setErrorMsg(`Erro ao adicionar cartão: ${error.message}`);
      return;
    }
    if (data) {
      setCards((prev) => [...prev, data as Card]);
      setNewCard({ name: "", due_day: 10, closing_days_before: 7, is_credit: true });
    }
  }

  async function updateCardField(
    id: string,
    patch: Partial<Pick<Card, "due_day" | "closing_days_before" | "active">>
  ) {
    setErrorMsg(null);
    const supabase = createClient();
    const { error } = await supabase.from("cards").update(patch).eq("id", id);
    if (error) {
      setErrorMsg(`Erro ao atualizar cartão: ${error.message}`);
      return;
    }
    setCards((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }

  async function addPerson(e: React.FormEvent) {
    e.preventDefault();
    if (!newPerson.name.trim()) return;
    setErrorMsg(null);
    setAddingPerson(true);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("people")
      .insert({
        user_id: userId,
        name: newPerson.name.trim(),
        whatsapp_phone: newPerson.whatsapp_phone.trim(),
        alert_days_before: newPerson.alert_days_before,
        is_self: false,
      })
      .select("*")
      .single();

    setAddingPerson(false);
    if (error) {
      setErrorMsg(`Erro ao adicionar responsável: ${error.message}`);
      return;
    }
    if (data) {
      setPeople((prev) => [...prev, data as Person]);
      setNewPerson({ name: "", whatsapp_phone: "", alert_days_before: 3 });
    }
  }

  async function updatePersonField(
    id: string,
    patch: Partial<Pick<Person, "whatsapp_phone" | "alert_days_before" | "active">>
  ) {
    setErrorMsg(null);
    const supabase = createClient();
    const { error } = await supabase.from("people").update(patch).eq("id", id);
    if (error) {
      setErrorMsg(`Erro ao atualizar responsável: ${error.message}`);
      return;
    }
    setPeople((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg sm:text-xl font-semibold text-zinc-100">Configurações</h1>
        <p className="text-xs text-zinc-400">
          Ajuste os dias de vencimento/fechamento dos cartões, telefones de WhatsApp e sua chave
          Pix.
        </p>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Perfil & Pix */}
      <form
        onSubmit={saveProfile}
        className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 space-y-4"
      >
        <h2 className="text-sm font-semibold text-zinc-100">Chave Pix & Alertas</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-zinc-400">
              Sua Chave Pix (incluída automaticamente nas cobranças de WhatsApp)
            </span>
            <input
              type="text"
              value={pixKey}
              onChange={(e) => setPixKey(e.target.value)}
              placeholder="E-mail, CPF, telefone ou chave aleatória"
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400">Antecedência padrão de alerta (dias)</span>
            <input
              type="number"
              min="0"
              max="30"
              value={defaultAlertDays}
              onChange={(e) => setDefaultAlertDays(Number(e.target.value) || 0)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100"
            />
          </label>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold px-4 py-2 text-xs transition cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {savingProfile ? "Salvando..." : "Salvar perfil"}
          </button>
          {profileSaved && (
            <span className="text-xs text-emerald-400">Salvo com sucesso!</span>
          )}
        </div>
      </form>

      {/* Cartões */}
      <section className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Cartões e Meios de Pagamento</h2>
          <p className="text-xs text-zinc-400">
            Regra de fechamento: <code className="text-zinc-300">Dia de Vencimento − Dias antes</code>.
            Você também pode cadastrar um cartão novo (ex: Bradesco) direto no texto do app ou
            Telegram.
          </p>
        </div>

        <div className="space-y-2">
          {cards.map((card) => (
            <div
              key={card.id}
              className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="min-w-[140px]">
                <div className="font-semibold text-zinc-100">{card.name}</div>
                <div className="text-[11px] text-zinc-500">
                  {card.is_credit ? "Crédito" : "À vista"}
                </div>
              </div>

              {card.is_credit && (
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-zinc-400">
                    Venc. dia
                    <input
                      type="number"
                      min="1"
                      max="31"
                      defaultValue={card.due_day}
                      onBlur={(e) =>
                        updateCardField(card.id, {
                          due_day: Math.min(31, Math.max(1, Number(e.target.value) || 10)),
                        })
                      }
                      className="w-14 rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-center text-zinc-100"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-zinc-400">
                    Fecha antes (dias)
                    <input
                      type="number"
                      min="0"
                      max="30"
                      defaultValue={card.closing_days_before}
                      onBlur={(e) =>
                        updateCardField(card.id, {
                          closing_days_before: Math.min(
                            30,
                            Math.max(0, Number(e.target.value) || 0)
                          ),
                        })
                      }
                      className="w-14 rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-center text-zinc-100"
                    />
                  </label>
                </div>
              )}

              <button
                type="button"
                onClick={() => updateCardField(card.id, { active: !card.active })}
                className={`px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer ${
                  card.active
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-zinc-700 bg-zinc-900 text-zinc-500"
                }`}
              >
                {card.active ? "Ativo" : "Inativo"}
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={addCard} className="pt-3 border-t border-zinc-800 flex flex-wrap gap-2 text-xs">
          <input
            type="text"
            value={newCard.name}
            onChange={(e) => setNewCard({ ...newCard, name: e.target.value })}
            placeholder="Novo cartão (ex: Bradesco)"
            className="flex-1 min-w-[160px] rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-zinc-100"
          />
          <input
            type="number"
            min="1"
            max="31"
            value={newCard.due_day}
            onChange={(e) => setNewCard({ ...newCard, due_day: Number(e.target.value) || 10 })}
            title="Dia de vencimento"
            className="w-24 rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-2 text-zinc-100"
            placeholder="Venc."
          />
          <input
            type="number"
            min="0"
            max="30"
            value={newCard.closing_days_before}
            onChange={(e) =>
              setNewCard({ ...newCard, closing_days_before: Number(e.target.value) || 7 })
            }
            title="Dias antes do fechamento"
            className="w-24 rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-2 text-zinc-100"
            placeholder="Fecha -d"
          />
          <button
            type="submit"
            disabled={addingCard}
            className="inline-flex items-center gap-1 rounded-lg bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 font-semibold px-3 py-2 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> {addingCard ? "Salvando..." : "Adicionar"}
          </button>
        </form>
      </section>

      {/* Responsáveis */}
      <section className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            Responsáveis (Donos dos Valores)
          </h2>
          <p className="text-xs text-zinc-400">
            Preencha o WhatsApp (com DDD) para o botão de cobrança abrir direto na conversa da
            pessoa.
          </p>
        </div>

        <div className="space-y-2">
          {people.map((person) => (
            <div
              key={person.id}
              className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="min-w-[110px]">
                <span className="font-semibold text-zinc-100">{person.name}</span>
                {person.is_self && (
                  <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">
                    Titular
                  </span>
                )}
              </div>

              {!person.is_self && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    defaultValue={person.whatsapp_phone}
                    placeholder="(81) 99999-0000"
                    onBlur={(e) =>
                      updatePersonField(person.id, { whatsapp_phone: e.target.value.trim() })
                    }
                    className="w-40 rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1 text-zinc-100"
                  />
                  <label className="flex items-center gap-1.5 text-zinc-400">
                    Alerta (dias)
                    <input
                      type="number"
                      min="0"
                      max="30"
                      defaultValue={person.alert_days_before}
                      onBlur={(e) =>
                        updatePersonField(person.id, {
                          alert_days_before: Math.max(0, Number(e.target.value) || 3),
                        })
                      }
                      className="w-14 rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-center text-zinc-100"
                    />
                  </label>
                </div>
              )}

              {!person.is_self && (
                <button
                  type="button"
                  onClick={() => updatePersonField(person.id, { active: !person.active })}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer ${
                    person.active
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-zinc-700 bg-zinc-900 text-zinc-500"
                  }`}
                >
                  {person.active ? "Ativo" : "Inativo"}
                </button>
              )}
            </div>
          ))}
        </div>

        <form onSubmit={addPerson} className="pt-3 border-t border-zinc-800 flex flex-wrap gap-2 text-xs">
          <input
            type="text"
            value={newPerson.name}
            onChange={(e) => setNewPerson({ ...newPerson, name: e.target.value })}
            placeholder="Nome do responsável"
            className="flex-1 min-w-[150px] rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-zinc-100"
          />
          <input
            type="text"
            value={newPerson.whatsapp_phone}
            onChange={(e) => setNewPerson({ ...newPerson, whatsapp_phone: e.target.value })}
            placeholder="WhatsApp com DDD"
            className="w-44 rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-zinc-100"
          />
          <button
            type="submit"
            disabled={addingPerson}
            className="inline-flex items-center gap-1 rounded-lg bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 font-semibold px-3 py-2 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> {addingPerson ? "Salvando..." : "Adicionar"}
          </button>
        </form>
      </section>

      {/* Segurança & Telegram */}
      <section className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 space-y-2 text-xs">
        <div className="flex items-center gap-2 text-emerald-400 font-semibold">
          <ShieldCheck className="w-4 h-4" />
          Segurança & Integração Telegram (Opcional)
        </div>
        <p className="text-zinc-400 leading-relaxed">
          Seu webhook do Telegram em <code className="text-zinc-200">/api/telegram/webhook</code>{" "}
          só aceita requisições contendo o cabeçalho{" "}
          <code className="text-zinc-200">X-Telegram-Bot-Api-Secret-Token</code> exato{" "}
          <strong>e</strong> originadas do seu <code className="text-zinc-200">chat_id</code>{" "}
          autorizado. Além disso, o banco aplica Row Level Security (RLS) em todas as tabelas.
        </p>
        <p className="text-zinc-500">
          Seu User ID no Supabase (para configurar <code className="text-zinc-300">TELEGRAM_OWNER_USER_ID</code>):{" "}
          <code className="text-zinc-200 select-all">{userId}</code>
        </p>
      </section>
    </div>
  );
}
