import type { Card } from "@/types/database";
import type { PluggyTransactionResponse } from "./pluggy";
import { calculateDueMonths } from "./finance";
import { detectInstallmentInDescription } from "./invoice-parser";

export interface MappedOpenFinanceTx {
  external_id: string;
  card_id: string;
  purchase_date: string; // YYYY-MM-DD
  due_month: string; // YYYY-MM-01
  description: string;
  amount: number;
  installment_number: number;
  installment_total: number;
  installment_label: string;
}

export interface ExistingTxFingerprint {
  card_id: string;
  purchase_date: string;
  due_month: string;
  amount: number;
  external_id: string | null;
  description?: string;
  installment_total?: number;
  person_id?: string;
  needs_review?: boolean;
}

export function normalizePurchaseKey(params: {
  card_id: string;
  purchase_date: string;
  description: string;
  installment_total: number;
}): string {
  const normDesc = params.description
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
  return `${params.card_id}|${params.purchase_date}|${normDesc}|${params.installment_total}`;
}

/**
 * Se já existe uma parcela aprovada da mesma compra parcelada (ex: 1/12 já atribuída ao Lucas),
 * retorna o `person_id` herdado para que futuras parcelas não precisem ser triadas de novo.
 */
export function findInheritedOwnerForInstallment(
  candidate: MappedOpenFinanceTx,
  existing: ExistingTxFingerprint[]
): string | null {
  if (candidate.installment_total <= 1) return null;

  const targetKey = normalizePurchaseKey({
    card_id: candidate.card_id,
    purchase_date: candidate.purchase_date,
    description: candidate.description,
    installment_total: candidate.installment_total,
  });

  for (const row of existing) {
    if (!row.person_id || !row.description) continue;
    if (row.needs_review) continue;
    if ((row.installment_total ?? 1) !== candidate.installment_total) continue;

    const rowKey = normalizePurchaseKey({
      card_id: row.card_id,
      purchase_date: row.purchase_date,
      description: row.description,
      installment_total: row.installment_total ?? 1,
    });
    if (rowKey === targetKey) {
      return row.person_id;
    }
  }

  return null;
}

export interface ReviewGroup<T> {
  key: string;
  items: T[];
  isInstallmentGroup: boolean;
  totalAmount: number;
  minInstallment: number;
  maxInstallment: number;
  installmentTotal: number;
  firstDueMonth: string;
  lastDueMonth: string;
}

/**
 * Agrupa itens da Caixa de Triagem que pertencem à mesma compra parcelada
 * (mesmo cartão, data de compra, descrição normalizada e total de parcelas > 1),
 * mantendo ordenação cronológica das parcelas dentro de cada grupo.
 */
export function groupReviewTransactions<
  T extends {
    id: string;
    card_id: string;
    purchase_date: string;
    due_month: string;
    description: string;
    amount: number;
    installment_number: number;
    installment_total: number;
  },
>(items: T[]): ReviewGroup<T>[] {
  const map = new Map<string, T[]>();

  for (const item of items) {
    const key =
      item.installment_total > 1
        ? normalizePurchaseKey({
            card_id: item.card_id,
            purchase_date: item.purchase_date,
            description: item.description,
            installment_total: item.installment_total,
          })
        : `single_${item.id}`;

    const list = map.get(key) ?? [];
    list.push(item);
    map.set(key, list);
  }

  const groups: ReviewGroup<T>[] = [];
  for (const [key, groupItems] of map.entries()) {
    const sorted = [...groupItems].sort((a, b) => a.installment_number - b.installment_number);
    const totalAmount = Number(
      sorted.reduce((sum, it) => sum + Number(it.amount), 0).toFixed(2)
    );
    const dueMonths = sorted.map((it) => it.due_month).sort();

    groups.push({
      key,
      items: sorted,
      isInstallmentGroup: sorted.length > 1,
      totalAmount,
      minInstallment: sorted[0].installment_number,
      maxInstallment: sorted[sorted.length - 1].installment_number,
      installmentTotal: sorted[0].installment_total,
      firstDueMonth: dueMonths[0],
      lastDueMonth: dueMonths[dueMonths.length - 1],
    });
  }

  // Ordena grupos pela data da compra mais recente primeiro
  return groups.sort((a, b) =>
    b.items[0].purchase_date.localeCompare(a.items[0].purchase_date)
  );
}

const PAYMENT_OR_REFUND_REGEX =
  /pagamento\s+(recebido|fatura|efetuado|de\s+fatura)|pagto\s+fatura|saldo\s+anterior|estorno|cr[eé]dito\s+em\s+fatura/i;

function extractDateISO(isoDateTime: string | null | undefined): string | null {
  if (!isoDateTime) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(isoDateTime.trim());
  return match ? match[1] : null;
}

/**
 * Converte uma transação da Pluggy em um lançamento pronto para a Caixa de Triagem.
 * Retorna `null` quando a transação deve ser ignorada (ex: pagamento de fatura, crédito/estorno).
 */
export function mapPluggyTransaction(
  tx: PluggyTransactionResponse,
  card: Pick<Card, "id" | "closing_days_before" | "due_day" | "is_credit">
): MappedOpenFinanceTx | null {
  const rawDesc = (tx.description || tx.descriptionRaw || "").trim();
  if (!rawDesc) return null;

  // Ignora pagamentos de fatura, estornos e créditos
  if (PAYMENT_OR_REFUND_REGEX.test(rawDesc)) {
    return null;
  }

  // Em contas/cartões na Pluggy:
  // - Cartão de crédito: compras vêm como DEBIT (ou valor positivo/negativo dependendo do conector),
  //   enquanto pagamentos de fatura/estornos vêm como CREDIT.
  // - Conta bancária: gastos vêm como DEBIT (ou valor negativo).
  if (tx.type === "CREDIT") {
    return null;
  }

  const amount = Number(Math.abs(tx.amount).toFixed(2));
  if (!Number.isFinite(amount) || amount <= 0) {
    return null;
  }

  const purchaseDate =
    extractDateISO(tx.creditCardMetadata?.purchaseDate) ?? extractDateISO(tx.date);
  if (!purchaseDate) return null;

  // 1. Parcela: prioriza creditCardMetadata; senão tenta detectar na descrição
  const detectedFromDesc = detectInstallmentInDescription(rawDesc);
  const metaNum = tx.creditCardMetadata?.installmentNumber;
  const metaTotal = tx.creditCardMetadata?.totalInstallments;

  let installmentNumber = detectedFromDesc.installment_number;
  let installmentTotal = detectedFromDesc.installment_total;
  const cleanDescription = detectedFromDesc.description;

  if (
    typeof metaNum === "number" &&
    typeof metaTotal === "number" &&
    metaNum >= 1 &&
    metaTotal >= 2 &&
    metaNum <= metaTotal
  ) {
    installmentNumber = Math.trunc(metaNum);
    installmentTotal = Math.trunc(metaTotal);
  }

  const installmentLabel =
    installmentTotal > 1 ? `${installmentNumber}/${installmentTotal}` : "Única";

  // 2. Mês de vencimento: usa billForecastDate (YYYY-MM) quando fornecido pela Pluggy,
  //    ou cai no motor determinístico (Dia de Vencimento - Dias antes do Fechamento).
  let dueMonth: string;
  const forecast = tx.creditCardMetadata?.billForecastDate;
  if (forecast && /^\d{4}-\d{2}$/.test(forecast.trim())) {
    dueMonth = `${forecast.trim()}-01`;
  } else {
    dueMonth = calculateDueMonths(
      purchaseDate,
      {
        closing_days_before: card.closing_days_before,
        due_day: card.due_day,
        is_credit: card.is_credit,
      },
      1
    )[0];
  }

  return {
    external_id: `pluggy_${tx.id}`,
    card_id: card.id,
    purchase_date: purchaseDate,
    due_month: dueMonth,
    description: cleanDescription,
    amount,
    installment_number: installmentNumber,
    installment_total: installmentTotal,
    installment_label: installmentLabel,
  };
}

function daysDiffISO(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  return Math.abs(Math.round((ta - tb) / (24 * 60 * 60 * 1000)));
}

/**
 * Deduplicação em 2 camadas:
 * - "exact": mesmo `external_id` já importado anteriormente do Open Finance.
 * - "heuristic": já existe lançamento manual/texto/fatura no mesmo cartão, mesmo mês de vencimento,
 *   valor praticamente idêntico (diferença <= R$ 0,05) e data de compra dentro de ±2 dias.
 */
export function classifyDuplicate(
  candidate: MappedOpenFinanceTx,
  existing: ExistingTxFingerprint[]
): "none" | "exact" | "heuristic" {
  for (const row of existing) {
    if (row.external_id && row.external_id === candidate.external_id) {
      return "exact";
    }
  }

  for (const row of existing) {
    if (row.card_id !== candidate.card_id) continue;
    if (row.due_month !== candidate.due_month) continue;
    if (Math.abs(Number(row.amount) - candidate.amount) > 0.05) continue;
    if (daysDiffISO(row.purchase_date, candidate.purchase_date) <= 2) {
      return "heuristic";
    }
  }

  return "none";
}
