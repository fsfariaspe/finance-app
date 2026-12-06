import { AppShell } from "@/components/AppShell";
import { InvoiceImporterClient } from "@/components/InvoiceImporterClient";
import { requireUserContext } from "@/lib/supabase/auth-page";

export const dynamic = "force-dynamic";

export default async function ImportInvoicePage() {
  const { user, cards, people } = await requireUserContext();

  return (
    <AppShell userEmail={user.email}>
      <InvoiceImporterClient cards={cards} people={people} />
    </AppShell>
  );
}
