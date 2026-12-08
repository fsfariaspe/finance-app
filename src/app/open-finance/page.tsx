import { AppShell } from "@/components/AppShell";
import { OpenFinanceClient } from "@/components/OpenFinanceClient";
import { requireUserContext } from "@/lib/supabase/auth-page";
import { isPluggyConfigured } from "@/lib/pluggy";
import type { PluggyConnection, TransactionWithRelations } from "@/types/database";

export const dynamic = "force-dynamic";

export default async function OpenFinancePage() {
  const { supabase, user, cards, people } = await requireUserContext();

  const [connectionsRes, reviewRes] = await Promise.all([
    supabase
      .from("pluggy_connections")
      .select("*")
      .order("created_at", { ascending: false }),
    supabase
      .from("transactions")
      .select(
        "*, card:cards(id,name,due_day,closing_days_before,is_credit), person:people(id,name,whatsapp_phone,alert_days_before,is_self)"
      )
      .eq("needs_review", true)
      .order("purchase_date", { ascending: false })
      .order("created_at", { ascending: false }),
  ]);

  return (
    <AppShell userEmail={user.email}>
      <OpenFinanceClient
        pluggyConfigured={isPluggyConfigured()}
        initialConnections={(connectionsRes.data ?? []) as PluggyConnection[]}
        initialCards={cards}
        initialPeople={people}
        initialReviewItems={(reviewRes.data ?? []) as unknown as TransactionWithRelations[]}
      />
    </AppShell>
  );
}
