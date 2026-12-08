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
