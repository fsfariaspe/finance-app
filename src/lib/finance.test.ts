import { describe, expect, it } from "vitest";
import {
  buildInstallmentPlan,
  calculateDueMonths,
  daysUntilCardDue,
  expandInvoiceInstallments,
  splitInstallmentAmounts,
} from "./finance";
import { buildWhatsAppChargeMessage, buildWhatsAppUrl, normalizeWhatsAppPhone } from "./whatsapp";

describe("calculateDueMonths", () => {
  it("coloca na fatura do mês atual quando compra ocorre antes ou no dia do fechamento", () => {
    // Vencimento dia 10, fecha 7 dias antes -> fecha dia 3
    const rule = { closing_days_before: 7, due_day: 10, is_credit: true };
    expect(calculateDueMonths("2026-12-03", rule, 1)).toEqual(["2026-12-01"]);
    expect(calculateDueMonths("2026-12-01", rule, 2)).toEqual(["2026-12-01", "2027-01-01"]);
  });

  it("empurra para o próximo mês quando compra ocorre após o fechamento", () => {
    // Vencimento dia 10, fecha 7 dias antes -> fecha dia 3; compra dia 4 cai em janeiro
    const rule = { closing_days_before: 7, due_day: 10, is_credit: true };
    expect(calculateDueMonths("2026-12-04", rule, 3)).toEqual([
      "2027-01-01",
      "2027-02-01",
      "2027-03-01",
    ]);
  });

  it("trata fechamento que vira para o mês anterior (ex: vencimento dia 5, fecha 10 dias antes)", () => {
    // Vencimento 2026-03-05 menos 10 dias = 2026-02-23
    const rule = { closing_days_before: 10, due_day: 5, is_credit: true };
    expect(calculateDueMonths("2026-02-23", rule, 1)).toEqual(["2026-03-01"]);
    expect(calculateDueMonths("2026-02-24", rule, 1)).toEqual(["2026-04-01"]);
  });

  it("ajusta vencimento dia 31 em fevereiro sem quebrar", () => {
    const rule = { closing_days_before: 7, due_day: 31, is_credit: true };
    // Fev 2026 tem 28 dias -> vencimento 28/02, fecha 21/02
    expect(calculateDueMonths("2026-02-21", rule, 1)).toEqual(["2026-02-01"]);
    expect(calculateDueMonths("2026-02-22", rule, 1)).toEqual(["2026-03-01"]);
  });

  it("usa o mês da compra para meios à vista (Pix/Débito)", () => {
    const rule = { closing_days_before: 0, due_day: 1, is_credit: false };
    expect(calculateDueMonths("2026-12-28", rule, 1)).toEqual(["2026-12-01"]);
  });
});

describe("splitInstallmentAmounts & buildInstallmentPlan", () => {
  it("distribui diferença residual de centavos na 1ª parcela", () => {
    expect(splitInstallmentAmounts(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(splitInstallmentAmounts(200, 3)).toEqual([66.66, 66.67, 66.67]);
  });

  it("gera rótulo 'Única' para 1x e 'i/N' em texto para parcelado", () => {
    const rule = { closing_days_before: 7, due_day: 10, is_credit: true };
    const unica = buildInstallmentPlan({
      purchaseDate: "2026-12-02",
      totalAmount: 50,
      installments: 1,
      cardRule: rule,
    });
    expect(unica[0].installment_label).toBe("Única");

    const parcelado = buildInstallmentPlan({
      purchaseDate: "2026-12-05",
      totalAmount: 100,
      installments: 3,
      cardRule: rule,
    });
    expect(parcelado.map((p) => p.installment_label)).toEqual(["1/3", "2/3", "3/3"]);
    expect(parcelado.map((p) => p.amount)).toEqual([33.34, 33.33, 33.33]);
  });
});

describe("expandInvoiceInstallments", () => {
  it("projeta parcelas futuras restantes a partir da parcela atual da fatura", () => {
    const items = expandInvoiceInstallments({
      purchaseDate: "2026-10-15",
      invoiceDueMonth: "2026-12-01",
      installmentAmount: 150,
      currentInstallment: 3,
      totalInstallments: 5,
      projectFuture: true,
    });
    expect(items.map((i) => ({ label: i.installment_label, due: i.due_month }))).toEqual([
      { label: "3/5", due: "2026-12-01" },
      { label: "4/5", due: "2027-01-01" },
      { label: "5/5", due: "2027-02-01" },
    ]);
  });
});

describe("daysUntilCardDue & WhatsApp helpers", () => {
  it("calcula dias restantes até o vencimento", () => {
    expect(daysUntilCardDue("2026-12-01", 10, "2026-12-07")).toEqual({
      dueDateISO: "2026-12-10",
      daysRemaining: 3,
    });
  });

  it("normaliza telefone e gera mensagem/URL de cobrança no WhatsApp", () => {
    expect(normalizeWhatsAppPhone("(81) 99999-1234")).toBe("5581999991234");
    const msg = buildWhatsAppChargeMessage(
      {
        personId: "p1",
        personName: "Lucas",
        whatsappPhone: "(81) 99999-1234",
        dueMonthISO: "2026-12-01",
        earliestDueDateISO: "2026-12-10",
        minDaysRemaining: 4,
        totalPending: 150,
        items: [
          {
            description: "Farmácia",
            amount: 150,
            installment_label: "1/2",
            purchase_date: "2026-11-20",
            card_name: "Nubank",
            due_date_iso: "2026-12-10",
          },
        ],
      },
      "flavio@pix.com"
    );
    expect(msg).toContain("Lucas");
    expect(msg).toContain("Farmácia (1/2)");
    expect(msg).toContain("flavio@pix.com");
    expect(buildWhatsAppUrl("(81) 99999-1234", msg)).toContain("https://wa.me/5581999991234?text=");
  });
});
