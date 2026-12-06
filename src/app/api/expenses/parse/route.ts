import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { extractExpenseFromText } from "@/lib/gemini";
import { buildInstallmentPlan, getTodayISO } from "@/lib/finance";
import type { Card, Person } from "@/types/database";

const BodySchema = z.object({
  text: z.string().trim().min(2, "Digite uma descrição de gasto."),
});

function findByNameCaseInsensitive<T extends { name: string }>(
  list: T[],
  name: string
): T | undefined {
  const norm = name.trim().toLowerCase();
  return (
    list.find((item) => item.name.trim().toLowerCase() === norm) ??
    list.find((item) => item.name.trim().toLowerCase().includes(norm)) ??
    list.find((item) => norm.includes(item.name.trim().toLowerCase()))
  );
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const body = BodySchema.parse(await request.json());

    const [{ data: cardsData, error: cardsErr }, { data: peopleData, error: peopleErr }] =
      await Promise.all([
        supabase
          .from("cards")
          .select("*")
          .eq("active", true)
          .order("is_credit", { ascending: false })
          .order("name", { ascending: true }),
        supabase
          .from("people")
          .select("*")
          .eq("active", true)
          .order("is_self", { ascending: false })
          .order("name", { ascending: true }),
      ]);

    if (cardsErr || peopleErr) {
      return NextResponse.json(
        { error: "Erro ao carregar cartões/responsáveis." },
        { status: 500 }
      );
    }

    const cards = (cardsData ?? []) as Card[];
    const people = (peopleData ?? []) as Person[];

    if (cards.length === 0 || people.length === 0) {
      return NextResponse.json(
        { error: "Cadastre ao menos um cartão e um responsável em Configurações." },
        { status: 400 }
      );
    }

    const extracted = await extractExpenseFromText({
      text: body.text,
      cardNames: cards.map((c) => c.name),
      personNames: people.map((p) => p.name),
      todayISO: getTodayISO(),
    });

    const matchedCard = findByNameCaseInsensitive(cards, extracted.card_name) ?? null;
    const matchedPerson =
      findByNameCaseInsensitive(people, extracted.person_name) ??
      people.find((p) => p.is_self) ??
      people[0];

    const fallbackRule = matchedCard
      ? {
          closing_days_before: matchedCard.closing_days_before,
          due_day: matchedCard.due_day,
          is_credit: matchedCard.is_credit,
        }
      : { closing_days_before: 7, due_day: 10, is_credit: true };

    const installments = buildInstallmentPlan({
      purchaseDate: extracted.purchase_date,
      totalAmount: extracted.total_amount,
      installments: extracted.installments,
      cardRule: fallbackRule,
    });

    return NextResponse.json({
      extracted,
      matchedCardId: matchedCard?.id ?? null,
      suggestedNewCardName: matchedCard ? null : extracted.card_name,
      matchedPersonId: matchedPerson.id,
      installments,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro ao interpretar gasto.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
