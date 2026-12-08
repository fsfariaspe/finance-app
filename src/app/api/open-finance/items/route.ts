import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  fetchPluggyAccounts,
  fetchPluggyItem,
  isPluggyConfigured,
  type PluggyAccountResponse,
} from "@/lib/pluggy";

const AddItemSchema = z.object({
  pluggy_item_id: z.string().trim().min(10, "Informe um Item ID válido da Pluggy."),
});

export async function GET(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const itemIdParam = searchParams.get("itemId");

    // Se pediu as contas de um item específico, busca direto na Pluggy
    if (itemIdParam) {
      if (!isPluggyConfigured()) {
        return NextResponse.json(
          { error: "PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET não configurados." },
          { status: 503 }
        );
      }
      const accounts = await fetchPluggyAccounts(itemIdParam);
      return NextResponse.json({ accounts });
    }

    const { data: connections, error } = await supabase
      .from("pluggy_connections")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      configured: isPluggyConfigured(),
      connections: connections ?? [],
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao consultar Open Finance." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    if (!isPluggyConfigured()) {
      return NextResponse.json(
        {
          error:
            "Configure PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env da VPS antes de conectar bancos.",
        },
        { status: 503 }
      );
    }

    const body = await request.json();
    const parsed = AddItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Item ID inválido." },
        { status: 400 }
      );
    }

    const itemId = parsed.data.pluggy_item_id;
    const [item, accounts] = await Promise.all([
      fetchPluggyItem(itemId),
      fetchPluggyAccounts(itemId),
    ]);

    const institutionName = item.connector?.name ?? "Instituição Conectada";
    const status = item.status ?? "ACTIVE";

    const { data: saved, error: upsertErr } = await supabase
      .from("pluggy_connections")
      .upsert(
        {
          user_id: user.id,
          pluggy_item_id: itemId,
          institution_name: institutionName,
          status,
          last_error: "",
        },
        { onConflict: "user_id,pluggy_item_id" }
      )
      .select("*")
      .single();

    if (upsertErr) {
      return NextResponse.json({ error: upsertErr.message }, { status: 500 });
    }

    return NextResponse.json({
      connection: saved,
      accounts: accounts as PluggyAccountResponse[],
    });
  } catch (err) {
    console.error("Erro em POST /api/open-finance/items:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao validar Item ID na Pluggy." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "ID da conexão obrigatório." }, { status: 400 });
    }

    const { error } = await supabase.from("pluggy_connections").delete().eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao remover conexão." },
      { status: 500 }
    );
  }
}
