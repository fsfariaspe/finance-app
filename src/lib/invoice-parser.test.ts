import { describe, expect, it } from "vitest";
import {
  detectInstallmentInDescription,
  parseInvoiceCSV,
  parseInvoiceOFX,
} from "./invoice-parser";

describe("detectInstallmentInDescription", () => {
  it("extrai padrões comuns de parcela de faturas brasileiras", () => {
    expect(detectInstallmentInDescription("AMAZON MARKETPLACE 03/10")).toEqual({
      description: "AMAZON MARKETPLACE",
      installment_number: 3,
      installment_total: 10,
    });

    expect(detectInstallmentInDescription("MAGALU - PARC 02/06")).toEqual({
      description: "MAGALU",
      installment_number: 2,
      installment_total: 6,
    });

    expect(detectInstallmentInDescription("LOJA X Parcela 4 de 12")).toEqual({
      description: "LOJA X",
      installment_number: 4,
      installment_total: 12,
    });
  });

  it("retorna 1/1 quando não há parcela", () => {
    expect(detectInstallmentInDescription("UBER *TRIP")).toEqual({
      description: "UBER *TRIP",
      installment_number: 1,
      installment_total: 1,
    });
  });
});

describe("parseInvoiceCSV", () => {
  it("faz parse de CSV brasileiro com ponto e vírgula, vírgula decimal e parcelas", () => {
    const csv = [
      "data;descricao;valor",
      "15/11/2026;FARMACIA PAGUE MENOS 02/03;89,90",
      "18/11/2026;UBER *TRIP;24,50",
      "20/11/2026;PAGAMENTO RECEBIDO;-500,00",
    ].join("\n");

    const items = parseInvoiceCSV(csv, "2026-12-01");
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({
      purchase_date: "2026-11-15",
      description: "FARMACIA PAGUE MENOS",
      amount: 89.9,
      installment_number: 2,
      installment_total: 3,
      is_credit_or_payment: false,
    });
    expect(items[2].is_credit_or_payment).toBe(true);
  });
});

describe("parseInvoiceOFX", () => {
  it("faz parse de blocos STMTTRN de OFX", () => {
    const ofx = `
      <STMTTRN>
      <TRNTYPE>DEBIT
      <DTPOSTED>20261110120000
      <TRNAMT>-149.90
      <MEMO>MERCADO LIVRE 01/04
      </STMTTRN>
    `;
    const items = parseInvoiceOFX(ofx);
    expect(items).toEqual([
      {
        purchase_date: "2026-11-10",
        description: "MERCADO LIVRE",
        amount: 149.9,
        installment_number: 1,
        installment_total: 4,
        is_credit_or_payment: false,
      },
    ]);
  });
});
