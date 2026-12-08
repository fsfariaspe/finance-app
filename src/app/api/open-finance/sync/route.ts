import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { syncOpenFinanceForUser } from "@/lib/open-finance-sync";

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const daysBack = typeof body?.daysBack === "number" ? body.daysBack : 45;

    const summary = await syncOpenFinanceForUser({
      supabase,
      userId: user.id,
      daysBack,
    });

    return NextResponse.json(summary);
  } catch (err) {
    console.error("Erro em POST /api/open-finance/sync:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao sincronizar Open Finance." },
      { status: 500 }
    );
  }
}
