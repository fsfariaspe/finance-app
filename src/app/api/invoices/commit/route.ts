import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { expandInvoiceInstallments } from "@/lib/finance";
import type { Person } from "@/types/database";

const InvoiceCommitSchema = z.object({
  cardId: z.string().uuid(),
  dueMonth: z.string().regex(/^\d{4}-\d{2}-01$/),
  filename: z.string().min(1),
  sourceType: z.enum(["pdf", "csv", "ofx"]),
  items: z
    .array(
      z.object({
        purchase_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        description: z.string().trim().min(1),
        amount: z.coerce.number().positive(),
        installment_number: z.coerce.number().int().min(1).default(1),
        installment_total: z.coerce.number().int().min(1).default(1),
        person_id: z.string().uuid(),
        project_future: z.boolean().default(true),
      })
    )
    .min(1, "Selecione ao menos um item para importar."),
});

function makeExternalId(parts: string[]): string {
  return (
    "inv_" +
    createHash("sha256")
      .update(parts.join("|"))
      .digest("hex")
      .slice(0, 24)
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

    const payload = InvoiceCommitSchema.parse(await request.json());

    const { data: peopleData } = await supabase.from("people").select("*");
    const peopleMap = new Map<string, Person>(
      ((peopleData ?? []) as Person[]).map((p) => [p.id, p])
    );

    const { data: batch, error: batchErr } = await supabase
      .from("import_batches")
      .insert({
        user_id: user.id,
        card_id: payload.cardId,
        due_month: payload.dueMonth,
        filename: payload.filename,
        source_type: payload.sourceType,
        items_count: payload.items.length,
      })
      .select("id")
      .single();

    if (batchErr || !batch) {
      return NextResponse.json(
        { error: batchErr?.message ?? "Erro ao registrar lote de importação." },
        { status: 500 }
      );
    }

    const rowsToInsert: Array<Record<string, unknown>> = [];

    for (let idx = 0; idx < payload.items.length; idx++) {
      const item = payload.items[idx];
      const person = peopleMap.get(item.person_id);
      const status = person?.is_self ? "own" : "pending";

      const expanded = expandInvoiceInstallments({
        purchaseDate: item.purchase_date,
        invoiceDueMonth: payload.dueMonth,
        installmentAmount: item.amount,
        currentInstallment: item.installment_number,
        totalInstallments: item.installment_total,
        projectFuture: item.project_future,
      });

      for (const inst of expanded) {
        const externalId = makeExternalId([
          payload.cardId,
          item.purchase_date,
          item.description.toLowerCase(),
          inst.amount.toFixed(2),
          inst.due_month,
          inst.installment_label,
          String(idx),
        ]);

        rowsToInsert.push({
          user_id: user.id,
          card_id: payload.cardId,
          person_id: item.person_id,
          purchase_date: inst.purchase_date,
          due_month: inst.due_month,
          description: item.description,
          amount: inst.amount,
          installment_number: inst.installment_number,
          installment_total: inst.installment_total,
          installment_label: inst.installment_label,
          reimbursement_status: status,
          source: "invoice_import",
          external_id: externalId,
          needs_review: false,
          import_batch_id: batch.id,
        });
      }
    }

    const { data: inserted, error: insertErr } = await supabase
      .from("transactions")
      .upsert(rowsToInsert, {
        onConflict: "user_id,external_id",
        ignoreDuplicates: true,
      })
      .select("id");

    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    return NextResponse.json({
      batchId: batch.id,
      importedRows: inserted?.length ?? rowsToInsert.length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro ao importar fatura.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
