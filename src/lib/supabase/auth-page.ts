import { redirect } from "next/navigation";
import { createClient } from "./server";
import type { Card, Person, Profile } from "@/types/database";

export async function requireUserContext() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    redirect("/login");
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const [cardsRes, peopleRes, profileRes] = await Promise.all([
    supabase
      .from("cards")
      .select("*")
      .order("is_credit", { ascending: false })
      .order("name", { ascending: true }),
    supabase
      .from("people")
      .select("*")
      .order("is_self", { ascending: false })
      .order("name", { ascending: true }),
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
  ]);

  return {
    supabase,
    user,
    cards: (cardsRes.data ?? []) as Card[],
    people: (peopleRes.data ?? []) as Person[],
    profile: (profileRes.data ?? null) as Profile | null,
  };
}
