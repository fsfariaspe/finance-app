/**
 * Motor financeiro 100% determinístico em TypeScript puro.
 * A IA nunca faz cálculos matemáticos — apenas extração semântica.
 */

export interface CardBillingRule {
  closing_days_before: number;
  due_day: number;
  is_credit: boolean;
}

export interface PlannedInstallment {
  purchase_date: string; // YYYY-MM-DD
  due_month: string; // YYYY-MM-01
  installment_number: number;
  installment_total: number;
  installment_label: string; // "1/10" ou "Única"
  amount: number;
}

/**
 * Retorna a quantidade de dias de um mês específico (1..12).
 */
export function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/**
 * Cria uma data UTC segura a partir de (ano, mês 1..12, dia),
 * ajustando dias que excedem o último dia do mês (ex: 31 em fevereiro -> 28/29).
 */
export function clampDateUTC(year: number, month1Based: number, day: number): Date {
  const maxDay = daysInMonth(year, month1Based);
  return new Date(Date.UTC(year, month1Based - 1, Math.min(day, maxDay)));
}

/**
 * Faz parse estrito de "YYYY-MM-DD" para Date em UTC (sem bug de timezone local).
 */
export function parseISODateUTC(dateStr: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Data inválida (esperado YYYY-MM-DD): "${dateStr}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return new Date(Date.UTC(year, month - 1, day));
}

export function formatMonthISO(year: number, month1Based: number): string {
  return `${String(year).padStart(4, "0")}-${String(month1Based).padStart(2, "0")}-01`;
}

export function addMonthsToYearMonth(
  year: number,
  month1Based: number,
  offset: number
): { year: number; month: number } {
  const total = year * 12 + (month1Based - 1) + offset;
  const newYear = Math.floor(total / 12);
  const newMonth = ((total % 12) + 12) % 12 + 1;
  return { year: newYear, month: newMonth };
}

/**
 * Calcula os meses de vencimento (YYYY-MM-01) de cada parcela.
 *
 * Regra de negócio (idêntica à especificação validada):
 *   Data de Fechamento = Data de Vencimento - closing_days_before
 *   Encontra o primeiro fechamento >= data_compra.
 *   Para meios não-crédito (Pix, Débito), usa o mês da compra.
 */
export function calculateDueMonths(
  purchaseDateStr: string,
  rule: CardBillingRule | null,
  installments: number
): string[] {
  const count = Math.max(1, Math.trunc(installments));
  const purchaseDate = parseISODateUTC(purchaseDateStr);
  const purchaseYear = purchaseDate.getUTCFullYear();
  const purchaseMonth = purchaseDate.getUTCMonth() + 1;

  if (!rule || !rule.is_credit) {
    return Array.from({ length: count }, (_, i) => {
      const { year, month } = addMonthsToYearMonth(purchaseYear, purchaseMonth, i);
      return formatMonthISO(year, month);
    });
  }

  // Começa testando 1 mês antes do mês da compra (para ciclos que fecham cedo)
  let cursor = addMonthsToYearMonth(purchaseYear, purchaseMonth, -1);

  for (let safety = 0; safety < 24; safety++) {
    const dueDate = clampDateUTC(cursor.year, cursor.month, rule.due_day);
    const closingDate = new Date(
      dueDate.getTime() - rule.closing_days_before * 24 * 60 * 60 * 1000
    );

    if (closingDate.getTime() >= purchaseDate.getTime()) {
      break;
    }
    cursor = addMonthsToYearMonth(cursor.year, cursor.month, 1);
  }

  return Array.from({ length: count }, (_, i) => {
    const { year, month } = addMonthsToYearMonth(cursor.year, cursor.month, i);
    return formatMonthISO(year, month);
  });
}

/**
 * Divide um valor total em N parcelas exatas em centavos,
 * somando qualquer diferença residual de arredondamento na 1ª parcela.
 */
export function splitInstallmentAmounts(totalAmount: number, installments: number): number[] {
  const count = Math.max(1, Math.trunc(installments));
  const totalCents = Math.round(totalAmount * 100);
  const baseCents = Math.round(totalCents / count);
  const residualCents = totalCents - baseCents * count;

  return Array.from({ length: count }, (_, i) => {
    const cents = i === 0 ? baseCents + residualCents : baseCents;
    return Number((cents / 100).toFixed(2));
  });
}

/**
 * Gera a lista completa de parcelas prontas para inserção no banco.
 */
export function buildInstallmentPlan(params: {
  purchaseDate: string;
  totalAmount: number;
  installments: number;
  cardRule: CardBillingRule | null;
}): PlannedInstallment[] {
  const count = Math.max(1, Math.trunc(params.installments));
  const dueMonths = calculateDueMonths(params.purchaseDate, params.cardRule, count);
  const amounts = splitInstallmentAmounts(params.totalAmount, count);

  return dueMonths.map((dueMonth, idx) => {
    const num = idx + 1;
    return {
      purchase_date: params.purchaseDate,
      due_month: dueMonth,
      installment_number: num,
      installment_total: count,
      installment_label: count > 1 ? `${num}/${count}` : "Única",
      amount: amounts[idx],
    };
  });
}

/**
 * A partir de um item lido de uma fatura de cartão (ex: parcela 3/10 na fatura de 2026-12-01),
 * gera a parcela atual e opcionalmente projeta as parcelas futuras restantes (4/10 até 10/10).
 */
export function expandInvoiceInstallments(params: {
  purchaseDate: string;
  invoiceDueMonth: string; // YYYY-MM-01
  installmentAmount: number;
  currentInstallment: number;
  totalInstallments: number;
  projectFuture: boolean;
}): PlannedInstallment[] {
  const current = Math.max(1, Math.trunc(params.currentInstallment));
  const total = Math.max(current, Math.trunc(params.totalInstallments));
  const baseDue = parseISODateUTC(params.invoiceDueMonth);
  const baseYear = baseDue.getUTCFullYear();
  const baseMonth = baseDue.getUTCMonth() + 1;
  const amount = Number(params.installmentAmount.toFixed(2));

  const end = params.projectFuture ? total : current;
  const result: PlannedInstallment[] = [];

  for (let n = current; n <= end; n++) {
    const offset = n - current;
    const { year, month } = addMonthsToYearMonth(baseYear, baseMonth, offset);
    result.push({
      purchase_date: params.purchaseDate,
      due_month: formatMonthISO(year, month),
      installment_number: n,
      installment_total: total,
      installment_label: total > 1 ? `${n}/${total}` : "Única",
      amount,
    });
  }

  return result;
}

/**
 * Calcula quantos dias faltam (negativo = atrasado) entre `referenceDate` e
 * o vencimento de uma fatura (`due_month` + `due_day` do cartão).
 */
export function daysUntilCardDue(
  dueMonthISO: string,
  dueDay: number,
  referenceDateISO: string
): { dueDateISO: string; daysRemaining: number } {
  const monthDate = parseISODateUTC(dueMonthISO);
  const year = monthDate.getUTCFullYear();
  const month = monthDate.getUTCMonth() + 1;
  const actualDue = clampDateUTC(year, month, dueDay);
  const ref = parseISODateUTC(referenceDateISO);

  const diffMs = actualDue.getTime() - ref.getTime();
  const daysRemaining = Math.round(diffMs / (24 * 60 * 60 * 1000));
  const dueDateISO = actualDue.toISOString().slice(0, 10);

  return { dueDateISO, daysRemaining };
}

export function formatBRL(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value);
}

export function formatMonthLabelPT(dueMonthISO: string): string {
  const dt = parseISODateUTC(dueMonthISO);
  const label = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function formatDateBR(dateISO: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!match) return dateISO;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function getCurrentMonthISO(now = new Date()): string {
  return formatMonthISO(now.getFullYear(), now.getMonth() + 1);
}

export function getTodayISO(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
