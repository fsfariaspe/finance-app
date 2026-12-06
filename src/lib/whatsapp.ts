import { formatBRL, formatDateBR, formatMonthLabelPT } from "./finance";

export interface BillingAlertItem {
  description: string;
  amount: number;
  installment_label: string;
  purchase_date: string;
  card_name: string;
  due_date_iso: string;
}

export interface PersonBillingSummary {
  personId: string;
  personName: string;
  whatsappPhone: string;
  dueMonthISO: string;
  earliestDueDateISO: string;
  minDaysRemaining: number;
  totalPending: number;
  items: BillingAlertItem[];
}

/**
 * Normaliza telefone brasileiro para formato aceito pelo wa.me (apenas dígitos, com DDI 55).
 */
export function normalizeWhatsAppPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && digits.length >= 12) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits;
}

/**
 * Monta mensagem clara e educada de cobrança/lembrete de fatura para o WhatsApp.
 */
export function buildWhatsAppChargeMessage(
  summary: PersonBillingSummary,
  pixKey?: string
): string {
  const monthLabel = formatMonthLabelPT(summary.dueMonthISO);
  const lines: string[] = [];

  lines.push(`Olá ${summary.personName}! Tudo bem?`);
  lines.push(
    `Segue o resumo dos seus gastos com vencimento em *${monthLabel}* (próximo vencimento em *${formatDateBR(summary.earliestDueDateISO)}*):`
  );
  lines.push("");

  // Agrupa por cartão para facilitar conferência
  const byCard = new Map<string, { dueDate: string; items: BillingAlertItem[]; subtotal: number }>();
  for (const item of summary.items) {
    const group = byCard.get(item.card_name) ?? {
      dueDate: item.due_date_iso,
      items: [],
      subtotal: 0,
    };
    group.items.push(item);
    group.subtotal = Number((group.subtotal + item.amount).toFixed(2));
    byCard.set(item.card_name, group);
  }

  for (const [cardName, group] of byCard.entries()) {
    lines.push(`*${cardName}* (vence ${formatDateBR(group.dueDate)}):`);
    for (const item of group.items) {
      const parc = item.installment_label !== "Única" ? ` (${item.installment_label})` : "";
      lines.push(`• ${item.description}${parc} — ${formatBRL(item.amount)}`);
    }
    if (byCard.size > 1) {
      lines.push(`_Subtotal ${cardName}: ${formatBRL(group.subtotal)}_`);
    }
    lines.push("");
  }

  lines.push(`*Total a pagar: ${formatBRL(summary.totalPending)}*`);

  if (pixKey && pixKey.trim()) {
    lines.push(`Chave Pix: ${pixKey.trim()}`);
  }

  return lines.join("\n");
}

/**
 * Gera a URL pronta do WhatsApp Web / App com a mensagem pré-preenchida.
 */
export function buildWhatsAppUrl(phone: string, message: string): string {
  const normalized = normalizeWhatsAppPhone(phone);
  const encoded = encodeURIComponent(message);
  if (normalized) {
    return `https://wa.me/${normalized}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}
