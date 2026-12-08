import { describe, expect, it } from "vitest";
import { classifyDuplicate, mapPluggyTransaction } from "./open-finance";

const nubankCard = {
  id: "card-nubank",
  closing_days_before: 7,
  due_day: 10,
  is_credit: true,
};

describe("mapPluggyTransaction", () => {
  it("mapeia transação parcelada usando creditCardMetadata e billForecastDate", () => {
    const mapped = mapPluggyTransaction(
      {
        id: "tx-123",
        accountId: "acc-1",
        description: "AMAZON MARKETPLACE",
        amount: -149.9,
        date: "2026-12-05T00:00:00.000Z",
        type: "DEBIT",
        status: "POSTED",
        creditCardMetadata: {
          installmentNumber: 2,
          totalInstallments: 6,
          purchaseDate: "2026-11-05T00:00:00.000Z",
          billForecastDate: "2026-12",
        },
      },
      nubankCard
    );

    expect(mapped).toEqual({
      external_id: "pluggy_tx-123",
      card_id: "card-nubank",
      purchase_date: "2026-11-05",
      due_month: "2026-12-01",
      description: "AMAZON MARKETPLACE",
      amount: 149.9,
      installment_number: 2,
      installment_total: 6,
      installment_label: "2/6",
    });
  });

  it("usa cálculo determinístico de vencimento quando Pluggy não envia billForecastDate", () => {
    // Cartão vence dia 10, fecha dia 3 -> compra dia 4 cai em janeiro/2027
    const mapped = mapPluggyTransaction(
      {
        id: "tx-456",
        accountId: "acc-1",
        description: "FARMACIA PAGUE MENOS 01/03",
        amount: 89.9,
        date: "2026-12-04T14:22:00.000Z",
        type: "DEBIT",
      },
      nubankCard
    );

    expect(mapped).toEqual({
      external_id: "pluggy_tx-456",
      card_id: "card-nubank",
      purchase_date: "2026-12-04",
      due_month: "2027-01-01",
      description: "FARMACIA PAGUE MENOS",
      amount: 89.9,
      installment_number: 1,
      installment_total: 3,
      installment_label: "1/3",
    });
  });

  it("ignora pagamentos de fatura e lançamentos CREDIT", () => {
    expect(
      mapPluggyTransaction(
        {
          id: "tx-pay",
          accountId: "acc-1",
          description: "PAGAMENTO RECEBIDO",
          amount: 1200,
          date: "2026-12-05T00:00:00.000Z",
          type: "CREDIT",
        },
        nubankCard
      )
    ).toBeNull();

    expect(
      mapPluggyTransaction(
        {
          id: "tx-pay-2",
          accountId: "acc-1",
          description: "Pagto fatura anterior",
          amount: -1200,
          date: "2026-12-05T00:00:00.000Z",
          type: "DEBIT",
        },
        nubankCard
      )
    ).toBeNull();
  });
});

describe("classifyDuplicate", () => {
  const candidate = {
    external_id: "pluggy_abc",
    card_id: "card-nubank",
    purchase_date: "2026-12-04",
    due_month: "2027-01-01",
    description: "UBER *TRIP",
    amount: 34.9,
    installment_number: 1,
    installment_total: 1,
    installment_label: "Única",
  };

  it("detecta duplicata exata pelo external_id", () => {
    expect(
      classifyDuplicate(candidate, [
        {
          card_id: "card-nubank",
          purchase_date: "2026-12-04",
          due_month: "2027-01-01",
          amount: 34.9,
          external_id: "pluggy_abc",
        },
      ])
    ).toBe("exact");
  });

  it("detecta duplicata heurística contra compra já lançada por texto/Telegram (±2 dias)", () => {
    expect(
      classifyDuplicate(candidate, [
        {
          card_id: "card-nubank",
          purchase_date: "2026-12-03", // 1 dia de diferença (comum entre data real e processamento do banco)
          due_month: "2027-01-01",
          amount: 34.9,
          external_id: null,
        },
      ])
    ).toBe("heuristic");
  });

  it("permite compra nova quando cartão, valor ou data diferem", () => {
    expect(
      classifyDuplicate(candidate, [
        {
          card_id: "card-nubank",
          purchase_date: "2026-12-01", // 3 dias de diferença
          due_month: "2027-01-01",
          amount: 34.9,
          external_id: null,
        },
      ])
    ).toBe("none");
  });
});
