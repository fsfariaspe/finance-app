import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { extractInvoiceFromDocument } from "@/lib/gemini";
import { parseInvoiceCSV, parseInvoiceOFX } from "@/lib/invoice-parser";
import type { ExtractedInvoiceItem } from "@/types/database";

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get("file");
    const cardId = String(formData.get("cardId") ?? "");
    const dueMonth = String(formData.get("dueMonth") ?? "");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Envie um arquivo de fatura (PDF, CSV ou OFX)." }, { status: 400 });
    }
    if (!cardId || !/^\d{4}-\d{2}-01$/.test(dueMonth)) {
      return NextResponse.json(
        { error: "Selecione o cartão e o mês de vencimento da fatura." },
        { status: 400 }
      );
    }
    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json({ error: "Arquivo excede o limite de 10 MB." }, { status: 400 });
    }

    const { data: card, error: cardErr } = await supabase
      .from("cards")
      .select("id, name")
      .eq("id", cardId)
      .single();

    if (cardErr || !card) {
      return NextResponse.json({ error: "Cartão não encontrado." }, { status: 404 });
    }

    const filename = file.name.toLowerCase();
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let items: ExtractedInvoiceItem[] = [];
    let sourceType: "pdf" | "csv" | "ofx" = "pdf";

    if (filename.endsWith(".csv") || file.type === "text/csv") {
      sourceType = "csv";
      items = parseInvoiceCSV(buffer.toString("utf-8"), dueMonth);
    } else if (filename.endsWith(".ofx") || filename.endsWith(".qfx")) {
      sourceType = "ofx";
      items = parseInvoiceOFX(buffer.toString("utf-8"));
    } else if (
      filename.endsWith(".pdf") ||
      file.type === "application/pdf" ||
      file.type.startsWith("image/")
    ) {
      sourceType = "pdf";
      const mimeType = file.type || "application/pdf";
      items = await extractInvoiceFromDocument({
        base64Data: buffer.toString("base64"),
        mimeType,
        cardName: card.name,
        invoiceDueMonth: dueMonth,
      });
    } else {
      return NextResponse.json(
        { error: "Formato não suportado. Envie PDF, CSV, OFX ou imagem da fatura." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      filename: file.name,
      sourceType,
      cardId: card.id,
      cardName: card.name,
      dueMonth,
      items,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro ao processar fatura.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
