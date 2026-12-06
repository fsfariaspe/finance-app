import { AppShell } from "@/components/AppShell";
import { SettingsClient } from "@/components/SettingsClient";
import { requireUserContext } from "@/lib/supabase/auth-page";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { user, profile, cards, people } = await requireUserContext();

  return (
    <AppShell userEmail={user.email}>
      <SettingsClient
        userId={user.id}
        initialProfile={profile}
        initialCards={cards}
        initialPeople={people}
      />
    </AppShell>
  );
}
