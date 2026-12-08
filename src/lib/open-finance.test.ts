import { describe, expect, it } from "vitest";
import {
  classifyDuplicate,
  findInheritedOwnerForInstallment,
  groupReviewTransactions,
  mapPluggyTransaction,
} from "./open-finance";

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

describe("groupReviewTransactions & findInheritedOwnerForInstallment", () => {
  it("agrupa 12 parcelas da mesma compra em 1 único card ordenado", () => {
    const groups = groupReviewTransactions([
      {
        id: "t10",
        card_id: "c1",
        purchase_date: "2026-11-27",
        due_month: "2027-09-01",
        description: "EVO*B LASERRecifeB",
        amount: 733.33,
        installment_number: 10,
        installment_total: 12,
      },
      {
        id: "t1",
        card_id: "c1",
        purchase_date: "2026-11-27",
        due_month: "2026-12-01",
        description: "EVO*B LASERRecifeB",
        amount: 733.37,
        installment_number: 1,
        installment_total: 12,
      },
      {
        id: "t-single",
        card_id: "c1",
        purchase_date: "2026-11-28",
        due_month: "2026-12-01",
        description: "UBER *TRIP",
        amount: 25,
        installment_number: 1,
        installment_total: 1,
      },
    ]);

    expect(groups).toHaveLength(2);
    // Compra mais recente (28/11) vem primeiro
    expect(groups[0].isInstallmentGroup).toBe(false);
    expect(groups[1].isInstallmentGroup).toBe(true);
    expect(groups[1].items.map((i) => i.installment_number)).toEqual([1, 10]);
    expect(groups[1].totalAmount).toBe(1466.7);
    expect(groups[1].firstDueMonth).toBe("2026-12-01");
    expect(groups[1].lastDueMonth).toBe("2027-09-01");
  });

  it("herda o responsável já aprovado de parcelas anteriores da mesma compra", () => {
    const owner = findInheritedOwnerForInstallment(
      {
        external_id: "pluggy_p4",
        card_id: "c1",
        purchase_date: "2026-10-10",
        due_month: "2027-01-01",
        description: "MAGALU",
        amount: 100,
        installment_number: 4,
        installment_total: 10,
        installment_label: "4/10",
      },
      [
        {
          card_id: "c1",
          purchase_date: "2026-10-10",
          due_month: "2026-12-01",
          amount: 100,
          external_id: "pluggy_p3",
          description: "MAGALU",
          installment_total: 10,
          person_id: "person-lucas",
          needs_review: false,
        },
      ]
    );
    expect(owner).toBe("person-lucas");
  });
});
