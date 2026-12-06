import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { buildInstallmentPlan } from "@/lib/finance";
import type { Card, Person } from "@/types/database";

const CommitSchema = z.object({
  purchase_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().trim().min(1),
  total_amount: z.coerce.number().positive(),
  installments: z.coerce.number().int().min(1).max(60),
  card_id: z.string().uuid().nullable(),
  new_card: z
    .object({
      name: z.string().trim().min(1),
      due_day: z.coerce.number().int().min(1).max(31).default(10),
      closing_days_before: z.coerce.number().int().min(0).max(30).default(7),
      is_credit: z.boolean().default(true),
    })
    .optional(),
  person_id: z.string().uuid(),
  source: z.enum(["web_text", "manual"]).default("web_text"),
  notes: z.string().optional().default(""),
});

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const payload = CommitSchema.parse(await request.json());

    let card: Card | null = null;

    if (payload.card_id) {
      const { data, error } = await supabase
        .from("cards")
        .select("*")
        .eq("id", payload.card_id)
        .single();
      if (error || !data) {
        return NextResponse.json({ error: "Cartão não encontrado." }, { status: 404 });
      }
      card = data as Card;
    } else if (payload.new_card) {
      // Permite cadastrar um novo cartão (ex: Bradesco) direto no fluxo de lançamento
      const { data: createdCard, error: createErr } = await supabase
        .from("cards")
        .upsert(
          {
            user_id: user.id,
            name: payload.new_card.name,
            bank_name: payload.new_card.name,
            due_day: payload.new_card.due_day,
            closing_days_before: payload.new_card.closing_days_before,
            is_credit: payload.new_card.is_credit,
            active: true,
          },
          { onConflict: "user_id,name" }
        )
        .select("*")
        .single();

      if (createErr || !createdCard) {
        return NextResponse.json(
          { error: createErr?.message ?? "Erro ao criar novo cartão." },
          { status: 400 }
        );
      }
      card = createdCard as Card;
    } else {
      return NextResponse.json(
        { error: "Selecione um cartão ou informe um novo cartão." },
        { status: 400 }
      );
    }

    const { data: personData, error: personErr } = await supabase
      .from("people")
      .select("*")
      .eq("id", payload.person_id)
      .single();

    if (personErr || !personData) {
      return NextResponse.json({ error: "Responsável não encontrado." }, { status: 404 });
    }
    const person = personData as Person;

    const planned = buildInstallmentPlan({
      purchaseDate: payload.purchase_date,
      totalAmount: payload.total_amount,
      installments: payload.installments,
      cardRule: {
        closing_days_before: card.closing_days_before,
        due_day: card.due_day,
        is_credit: card.is_credit,
      },
    });

    const rows = planned.map((p) => ({
      user_id: user.id,
      card_id: card.id,
      person_id: person.id,
      purchase_date: p.purchase_date,
      due_month: p.due_month,
      description: payload.description,
      amount: p.amount,
      installment_number: p.installment_number,
      installment_total: p.installment_total,
      installment_label: p.installment_label,
      reimbursement_status: person.is_self ? "own" : "pending",
      source: payload.source,
      needs_review: false,
      notes: payload.notes,
    }));

    const { data: inserted, error: insertErr } = await supabase
      .from("transactions")
      .insert(rows)
      .select("*");

    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    return NextResponse.json({
      card,
      insertedCount: inserted?.length ?? rows.length,
      transactions: inserted ?? [],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro ao salvar lançamento.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
