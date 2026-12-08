import { NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { syncOpenFinanceForUser } from "@/lib/open-finance-sync";

/**
 * Endpoint para sincronização automática agendada (via crontab da VPS ou n8n).
 * Protegido por segredo forte no header: Authorization: Bearer <OPEN_FINANCE_CRON_SECRET>
 */
export async function POST(request: Request) {
  const expectedSecret = process.env.OPEN_FINANCE_CRON_SECRET;
  const ownerUserId = process.env.OPEN_FINANCE_OWNER_USER_ID || process.env.TELEGRAM_OWNER_USER_ID;

  if (!expectedSecret || !ownerUserId) {
    return NextResponse.json(
      { error: "Cron Open Finance não configurado no servidor." },
      { status: 503 }
    );
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  if (!token || token !== expectedSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const admin = createAdminSupabaseClient();
    const summary = await syncOpenFinanceForUser({
      supabase: admin,
      userId: ownerUserId,
      daysBack: 30,
    });
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    console.error("Erro em /api/open-finance/cron:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro na sincronização automática." },
      { status: 500 }
    );
  }
}
