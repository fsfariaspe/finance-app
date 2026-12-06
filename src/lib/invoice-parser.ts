import type { ExtractedInvoiceItem } from "@/types/database";

/**
 * Extrai indicação de parcela em descrições brasileiras de fatura.
 * Exemplos: "MERCADO LIVRE 03/10", "LOJA X - Parcela 2/6", "AMAZON (4 de 12)".
 */
export function detectInstallmentInDescription(rawDescription: string): {
  description: string;
  installment_number: number;
  installment_total: number;
} {
  const regex = /(?:\bparc(?:ela)?\.?\s*)?\(?(\d{1,2})\s*(?:\/|\s+de\s+)\s*(\d{1,2})\)?/i;
  const match = regex.exec(rawDescription);
  if (match) {
    const num = Number(match[1]);
    const total = Number(match[2]);
    if (num >= 1 && total >= 2 && num <= total && total <= 48) {
      const cleaned = rawDescription
        .replace(match[0], "")
        .replace(/[-–—]\s*$/, "")
        .replace(/\s{2,}/g, " ")
        .trim();
      return {
        description: cleaned || rawDescription.trim(),
        installment_number: num,
        installment_total: total,
      };
    }
  }
  return {
    description: rawDescription.trim(),
    installment_number: 1,
    installment_total: 1,
  };
}

/**
 * Faz parse de números monetários em formatos BR ("1.234,56" ou "R$ -45,90") e US ("1234.56").
 */
export function parseMoneyAmount(raw: string): number {
  let s = raw.replace(/[R$\s]/g, "").trim();
  if (!s) return NaN;

  // Se contém vírgula e ponto, decide qual é separador decimal pela última ocorrência
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");

  if (lastComma > lastDot) {
    // Formato BR: 1.234,56
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (lastDot > lastComma && lastComma !== -1) {
    // Formato US: 1,234.56
    s = s.replace(/,/g, "");
  } else if (lastComma !== -1 && lastDot === -1) {
    // Só vírgula: 45,90
    s = s.replace(",", ".");
  }

  return Number(s);
}

/**
 * Faz parse de datas comuns em CSVs brasileiros (YYYY-MM-DD, DD/MM/YYYY, DD/MM/YY).
 */
export function parseFlexibleDate(raw: string, fallbackYear: number): string | null {
  const s = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const brFull = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (brFull) return `${brFull[3]}-${brFull[2]}-${brFull[1]}`;

  const brShort = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(s);
  if (brShort) return `20${brShort[3]}-${brShort[2]}-${brShort[1]}`;

  const dayMonth = /^(\d{2})\/(\d{2})$/.exec(s);
  if (dayMonth) return `${fallbackYear}-${dayMonth[2]}-${dayMonth[1]}`;

  return null;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Parser determinístico para faturas CSV (Nubank, Itaú, Santander, Mercado Pago, etc.).
 */
export function parseInvoiceCSV(
  csvText: string,
  invoiceDueMonth: string
): ExtractedInvoiceItem[] {
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) return [];

  const headerLine = lines[0];
  const delimiter =
    (headerLine.match(/;/g)?.length ?? 0) > (headerLine.match(/,/g)?.length ?? 0)
      ? ";"
      : ",";

  const headers = splitCsvLine(headerLine, delimiter).map((h) =>
    h
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
  );

  const dateIdx = headers.findIndex((h) => h.includes("data") || h === "date");
  const descIdx = headers.findIndex(
    (h) =>
      h.includes("title") ||
      h.includes("desc") ||
      h.includes("lancamento") ||
      h.includes("estabelecimento") ||
      h.includes("historico")
  );
  const amountIdx = headers.findIndex(
    (h) => h.includes("amount") || h.includes("valor") || h.includes("value")
  );

  if (dateIdx === -1 || descIdx === -1 || amountIdx === -1) {
    throw new Error(
      "Não foi possível identificar as colunas de Data, Descrição e Valor no CSV. Tente enviar o PDF da fatura."
    );
  }

  const fallbackYear = Number(invoiceDueMonth.slice(0, 4));
  const items: ExtractedInvoiceItem[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    if (cols.length <= Math.max(dateIdx, descIdx, amountIdx)) continue;

    const dateISO = parseFlexibleDate(cols[dateIdx], fallbackYear);
    const amount = parseMoneyAmount(cols[amountIdx]);
    const rawDesc = cols[descIdx];

    if (!dateISO || !rawDesc || Number.isNaN(amount) || amount === 0) continue;

    const isPayment =
      amount < 0 ||
      /pagamento\s+recebido|estorno|credito\s+em\s+fatura/i.test(rawDesc);

    const parsedDesc = detectInstallmentInDescription(rawDesc);

    items.push({
      purchase_date: dateISO,
      description: parsedDesc.description,
      amount: Math.abs(Number(amount.toFixed(2))),
      installment_number: parsedDesc.installment_number,
      installment_total: parsedDesc.installment_total,
      is_credit_or_payment: isPayment,
    });
  }

  return items;
}

/**
 * Parser determinístico para arquivos OFX de bancos brasileiros.
 */
export function parseInvoiceOFX(ofxText: string): ExtractedInvoiceItem[] {
  const blocks = ofxText.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi) ?? [];
  const items: ExtractedInvoiceItem[] = [];

  for (const block of blocks) {
    const dtMatch = /<DTPOSTED>(\d{4})(\d{2})(\d{2})/i.exec(block);
    const amtMatch = /<TRNAMT>([-+]?\d+(?:[.,]\d+)?)/i.exec(block);
    const memoMatch = /<MEMO>([^<\r\n]+)/i.exec(block);
    const nameMatch = /<NAME>([^<\r\n]+)/i.exec(block);

    if (!dtMatch || !amtMatch) continue;

    const dateISO = `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}`;
    const rawAmount = parseMoneyAmount(amtMatch[1]);
    const rawDesc = (memoMatch?.[1] ?? nameMatch?.[1] ?? "").trim();

    if (!rawDesc || Number.isNaN(rawAmount) || rawAmount === 0) continue;

    // Em OFX de cartão, compras costumam vir negativas e pagamentos positivos
    const isPayment =
      rawAmount > 0 || /pagamento\s+recebido|estorno/i.test(rawDesc);

    const parsedDesc = detectInstallmentInDescription(rawDesc);

    items.push({
      purchase_date: dateISO,
      description: parsedDesc.description,
      amount: Math.abs(Number(rawAmount.toFixed(2))),
      installment_number: parsedDesc.installment_number,
      installment_total: parsedDesc.installment_total,
      is_credit_or_payment: isPayment,
    });
  }

  return items;
}
