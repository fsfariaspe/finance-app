import { AppShell } from "@/components/AppShell";
import { AlertsClient } from "@/components/AlertsClient";
import { requireUserContext } from "@/lib/supabase/auth-page";

export const dynamic = "force-dynamic";

export default async function AlertsPage() {
  const { user, profile } = await requireUserContext();

  return (
    <AppShell userEmail={user.email}>
      <AlertsClient initialProfile={profile} />
    </AppShell>
  );
}
