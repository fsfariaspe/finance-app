import { AppShell } from "@/components/AppShell";
import { DashboardClient } from "@/components/DashboardClient";
import { requireUserContext } from "@/lib/supabase/auth-page";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { user, cards, people } = await requireUserContext();

  return (
    <AppShell userEmail={user.email}>
      <DashboardClient initialCards={cards} initialPeople={people} />
    </AppShell>
  );
}
