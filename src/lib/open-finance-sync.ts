import type { SupabaseClient } from "@supabase/supabase-js";
import type { Card, Person } from "@/types/database";
import { fetchPluggyTransactions, isPluggyConfigured } from "./pluggy";
import {
  classifyDuplicate,
  findInheritedOwnerForInstallment,
  mapPluggyTransaction,
  type ExistingTxFingerprint,
} from "./open-finance";

export interface OpenFinanceSyncResult {
  synced_cards: number;
  fetched_total: number;
  imported_count: number;
  skipped_exact: number;
  skipped_heuristic: number;
  ignored_non_expense: number;
  errors: { card_name: string; error: string }[];
}

function isoDaysAgo(days: number): string {
  const dt = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return dt.toISOString().slice(0, 10);
}

/**
 * Executa a sincronização de todos os cartões vinculados ao Pluggy de um usuário.
 * Usado tanto pela rota autenticada do Web App quanto pelo endpoint de Cron/n8n.
 */
export async function syncOpenFinanceForUser(params: {
  supabase: SupabaseClient;
  userId: string;
  daysBack?: number;
}): Promise<OpenFinanceSyncResult> {
  if (!isPluggyConfigured()) {
    throw new Error(
      "Pluggy não configurado no servidor. Defina PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env."
    );
  }

  const daysBack = Math.min(120, Math.max(7, params.daysBack ?? 45));
  const fromDateISO = isoDaysAgo(daysBack);

  const [{ data: cardsData, error: cardsErr }, { data: peopleData, error: peopleErr }] =
    await Promise.all([
      params.supabase
        .from("cards")
        .select("*")
        .eq("user_id", params.userId)
        .eq("active", true)
        .not("pluggy_account_id", "is", null),
      params.supabase
        .from("people")
        .select("*")
        .eq("user_id", params.userId)
        .eq("active", true)
        .order("is_self", { ascending: false }),
    ]);

  if (cardsErr) throw new Error(`Erro ao ler cartões: ${cardsErr.message}`);
  if (peopleErr) throw new Error(`Erro ao ler responsáveis: ${peopleErr.message}`);

  const linkedCards = ((cardsData ?? []) as Card[]).filter((c) => Boolean(c.pluggy_account_id));
  const people = (peopleData ?? []) as Person[];
  const defaultPerson = people.find((p) => p.is_self) ?? people[0];

  if (!defaultPerson) {
    throw new Error("Nenhum responsável cadastrado para atribuir os lançamentos.");
  }

  const result: OpenFinanceSyncResult = {
    synced_cards: 0,
    fetched_total: 0,
    imported_count: 0,
    skipped_exact: 0,
    skipped_heuristic: 0,
    ignored_non_expense: 0,
    errors: [],
  };

  if (linkedCards.length === 0) {
    return result;
  }

  const peopleMap = new Map<string, Person>(people.map((p) => [p.id, p]));

  // Busca transações recentes para deduplicação exata, heurística e herança de dono de parcelas
  const lookbackForDedup = isoDaysAgo(Math.max(daysBack + 15, 180));
  const { data: existingRows } = await params.supabase
    .from("transactions")
    .select(
      "card_id,purchase_date,due_month,amount,external_id,description,installment_total,person_id,needs_review"
    )
    .eq("user_id", params.userId)
    .gte("purchase_date", lookbackForDedup);

  const existingFingerprints: ExistingTxFingerprint[] = (existingRows ?? []).map((r) => ({
    card_id: String(r.card_id),
    purchase_date: String(r.purchase_date),
    due_month: String(r.due_month),
    amount: Number(r.amount),
    external_id: r.external_id ? String(r.external_id) : null,
    description: r.description ? String(r.description) : undefined,
    installment_total: r.installment_total ? Number(r.installment_total) : 1,
    person_id: r.person_id ? String(r.person_id) : undefined,
    needs_review: Boolean(r.needs_review),
  }));

  const rowsToInsert: Record<string, unknown>[] = [];
  const touchedItemIds = new Set<string>();

  for (const card of linkedCards) {
    const accountId = card.pluggy_account_id!;
    try {
      const pluggyTxs = await fetchPluggyTransactions(accountId, { from: fromDateISO });
      result.synced_cards += 1;
      result.fetched_total += pluggyTxs.length;
      if (card.pluggy_item_id) touchedItemIds.add(card.pluggy_item_id);

      for (const ptx of pluggyTxs) {
        const mapped = mapPluggyTransaction(ptx, card);
        if (!mapped) {
          result.ignored_non_expense += 1;
          continue;
        }

        const dupKind = classifyDuplicate(mapped, existingFingerprints);
        if (dupKind === "exact") {
          result.skipped_exact += 1;
          continue;
        }
        if (dupKind === "heuristic") {
          result.skipped_heuristic += 1;
          continue;
        }

        const inheritedPersonId = findInheritedOwnerForInstallment(mapped, existingFingerprints);
        const assignedPerson =
          (inheritedPersonId ? peopleMap.get(inheritedPersonId) : null) ?? defaultPerson;
        const autoApproved = Boolean(inheritedPersonId && peopleMap.has(inheritedPersonId));

        // Evita duplicar dentro do próprio lote
        existingFingerprints.push({
          card_id: mapped.card_id,
          purchase_date: mapped.purchase_date,
          due_month: mapped.due_month,
          amount: mapped.amount,
          external_id: mapped.external_id,
          description: mapped.description,
          installment_total: mapped.installment_total,
          person_id: assignedPerson.id,
          needs_review: !autoApproved,
        });

        rowsToInsert.push({
          user_id: params.userId,
          card_id: mapped.card_id,
          person_id: assignedPerson.id,
          purchase_date: mapped.purchase_date,
          due_month: mapped.due_month,
          description: mapped.description,
          amount: mapped.amount,
          installment_number: mapped.installment_number,
          installment_total: mapped.installment_total,
          installment_label: mapped.installment_label,
          reimbursement_status: assignedPerson.is_self ? "own" : "pending",
          source: "open_finance",
          external_id: mapped.external_id,
          needs_review: !autoApproved, // Se herdou dono de parcela anterior, já entra aprovado!
          notes: "Importado via Open Finance (Meu Pluggy)",
        });
      }
    } catch (err) {
      result.errors.push({
        card_name: card.name,
        error: err instanceof Error ? err.message : "Erro ao sincronizar conta",
      });
    }
  }

  if (rowsToInsert.length > 0) {
    const { data: inserted, error: insertErr } = await params.supabase
      .from("transactions")
      .upsert(rowsToInsert, { onConflict: "user_id,external_id", ignoreDuplicates: true })
      .select("id");

    if (insertErr) {
      throw new Error(`Erro ao gravar compras do Open Finance: ${insertErr.message}`);
    }
    result.imported_count = inserted?.length ?? rowsToInsert.length;
  }

  // Atualiza timestamp de última sincronização nas conexões tocadas
  if (touchedItemIds.size > 0) {
    await params.supabase
      .from("pluggy_connections")
      .update({
        last_synced_at: new Date().toISOString(),
        last_error: "",
      })
      .eq("user_id", params.userId)
      .in("pluggy_item_id", Array.from(touchedItemIds));
  }

  return result;
}
