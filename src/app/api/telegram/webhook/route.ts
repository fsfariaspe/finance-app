import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { extractExpenseFromText } from "@/lib/gemini";
import {
  buildInstallmentPlan,
  formatBRL,
  formatMonthLabelPT,
  getTodayISO,
} from "@/lib/finance";
import type { Card, Person } from "@/types/database";

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

async function sendTelegramReply(chatId: number | string, text: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "Markdown",
      }),
    });
  } catch (err) {
    console.error("Erro ao responder no Telegram:", err);
  }
}

function findByName<T extends { name: string }>(list: T[], name: string): T | undefined {
  const norm = name.trim().toLowerCase();
  return (
    list.find((item) => item.name.trim().toLowerCase() === norm) ??
    list.find((item) => item.name.trim().toLowerCase().includes(norm)) ??
    list.find((item) => norm.includes(item.name.trim().toLowerCase()))
  );
}

/**
 * Webhook do Telegram com DUPLA TRAVA DE SEGURANÇA:
 * 1. Valida o header X-Telegram-Bot-Api-Secret-Token (comparação timing-safe).
 * 2. Valida se message.chat.id corresponde exatamente ao TELEGRAM_ALLOWED_CHAT_ID.
 */
export async function POST(request: Request) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const allowedChatId = process.env.TELEGRAM_ALLOWED_CHAT_ID;
  const ownerUserId = process.env.TELEGRAM_OWNER_USER_ID;

  if (!expectedSecret || !allowedChatId || !ownerUserId) {
    return NextResponse.json(
      { error: "Webhook do Telegram não configurado no servidor." },
      { status: 503 }
    );
  }

  // Trava 1: Secret Token no cabeçalho HTTP
  const receivedSecret = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!receivedSecret || !safeCompare(receivedSecret, expectedSecret)) {
    return NextResponse.json({ error: "Acesso negado." }, { status: 403 });
  }

  const payload = await request.json().catch(() => null);
  const messageText: string | undefined = payload?.message?.text;
  const chatId = payload?.message?.chat?.id;

  if (!messageText || !chatId) {
    return NextResponse.json({ ok: true });
  }

  // Trava 2: Lista branca estrita de chat_id
  if (String(chatId) !== String(allowedChatId)) {
    console.warn(`Tentativa bloqueada de chat_id não autorizado: ${chatId}`);
    return NextResponse.json({ ok: true });
  }

  if (messageText.startsWith("/start")) {
    await sendTelegramReply(
      chatId,
      "Olá! Pode mandar seus gastos em texto livre (ex: _Mercado 180 em 2x no Nubank pro Lucas_)."
    );
    return NextResponse.json({ ok: true });
  }

  try {
    const supabase = createAdminClient();

    const [{ data: cardsData }, { data: peopleData }] = await Promise.all([
      supabase.from("cards").select("*").eq("user_id", ownerUserId).eq("active", true),
      supabase.from("people").select("*").eq("user_id", ownerUserId).eq("active", true),
    ]);

    const cards = (cardsData ?? []) as Card[];
    const people = (peopleData ?? []) as Person[];

    const extracted = await extractExpenseFromText({
      text: messageText,
      cardNames: cards.map((c) => c.name),
      personNames: people.map((p) => p.name),
      todayISO: getTodayISO(),
    });

    let card = findByName(cards, extracted.card_name);
    let createdNewCardNotice = "";

    // Se o usuário citou um cartão novo (ex: Bradesco), cadastra automaticamente
    if (!card && extracted.is_new_card_suggestion) {
      const { data: createdCard } = await supabase
        .from("cards")
        .upsert(
          {
            user_id: ownerUserId,
            name: extracted.card_name,
            bank_name: extracted.card_name,
            closing_days_before: 7,
            due_day: 10,
            is_credit: true,
            active: true,
          },
          { onConflict: "user_id,name" }
        )
        .select("*")
        .single();

      if (createdCard) {
        card = createdCard as Card;
        createdNewCardNotice = `\n_Cadastrei o cartão "${card.name}" (venc. padrão dia 10, fecha 7d antes — ajuste em Configurações)._`;
      }
    }

    if (!card) {
      card = cards.find((c) => c.is_credit) ?? cards[0];
    }

    const person =
      findByName(people, extracted.person_name) ??
      people.find((p) => p.is_self) ??
      people[0];

    const planned = buildInstallmentPlan({
      purchaseDate: extracted.purchase_date,
      totalAmount: extracted.total_amount,
      installments: extracted.installments,
      cardRule: {
        closing_days_before: card.closing_days_before,
        due_day: card.due_day,
        is_credit: card.is_credit,
      },
    });

    const rows = planned.map((p) => ({
      user_id: ownerUserId,
      card_id: card.id,
      person_id: person.id,
      purchase_date: p.purchase_date,
      due_month: p.due_month,
      description: extracted.description,
      amount: p.amount,
      installment_number: p.installment_number,
      installment_total: p.installment_total,
      installment_label: p.installment_label,
      reimbursement_status: person.is_self ? "own" : "pending",
      source: "telegram",
      needs_review: false,
    }));

    const { error: insertErr } = await supabase.from("transactions").insert(rows);
    if (insertErr) throw new Error(insertErr.message);

    const firstDue = formatMonthLabelPT(planned[0].due_month);
    const parcelSummary =
      planned.length > 1
        ? `${planned.length}x de ${formatBRL(planned[0].amount)} (1ª em ${firstDue})`
        : `À vista (${firstDue})`;

    await sendTelegramReply(
      chatId,
      `✅ *Registrado!*\n• *Descrição:* ${extracted.description}\n• *Valor:* ${formatBRL(
        extracted.total_amount
      )} — ${parcelSummary}\n• *Cartão:* ${card.name}\n• *Responsável:* ${person.name}${createdNewCardNotice}`
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro interno";
    console.error("Erro no webhook do Telegram:", msg);
    await sendTelegramReply(chatId, `❌ Não consegui registrar esse gasto: ${msg}`);
    return NextResponse.json({ ok: true });
  }
}
