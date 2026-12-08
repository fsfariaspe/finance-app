/**
 * Cliente HTTP leve para a API da Pluggy / Meu Pluggy (Open Finance Brasil).
 * Executa APENAS no servidor — PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET nunca vão ao browser.
 */

const PLUGGY_BASE_URL = "https://api.pluggy.ai";

export interface PluggyItemResponse {
  id: string;
  status: string;
  executionStatus?: string;
  lastUpdatedAt?: string | null;
  connector?: {
    id: number;
    name: string;
    institutionUrl?: string;
  };
}

export interface PluggyAccountResponse {
  id: string;
  itemId: string;
  type: "BANK" | "CREDIT" | string;
  subtype?: string;
  name: string;
  number?: string;
  balance?: number;
  currencyCode?: string;
  creditData?: {
    brand?: string;
    balanceCloseDate?: string;
    balanceDueDate?: string;
    creditLimit?: number;
  } | null;
}

export interface PluggyTransactionResponse {
  id: string;
  accountId: string;
  description: string;
  descriptionRaw?: string | null;
  amount: number;
  date: string; // ISO datetime
  type: "DEBIT" | "CREDIT" | string;
  status?: "POSTED" | "PENDING" | string;
  currencyCode?: string;
  creditCardMetadata?: {
    installmentNumber?: number | null;
    totalInstallments?: number | null;
    totalAmount?: number | null;
    purchaseDate?: string | null;
    billId?: string | null;
    billForecastDate?: string | null; // "YYYY-MM"
    cardNumber?: string | null;
    paymentType?: string | null;
  } | null;
}

// Cache em memória da apiKey (válida por 2h na Pluggy; renovamos após 90 min)
let cachedApiKey: { token: string; expiresAt: number } | null = null;

export function isPluggyConfigured(): boolean {
  return Boolean(process.env.PLUGGY_CLIENT_ID && process.env.PLUGGY_CLIENT_SECRET);
}

export async function getPluggyApiKey(): Promise<string> {
  const now = Date.now();
  if (cachedApiKey && cachedApiKey.expiresAt > now) {
    return cachedApiKey.token;
  }

  const clientId = process.env.PLUGGY_CLIENT_ID;
  const clientSecret = process.env.PLUGGY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error(
      "Credenciais PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET não configuradas no servidor."
    );
  }

  const res = await fetch(`${PLUGGY_BASE_URL}/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId, clientSecret }),
    cache: "no-store",
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Falha ao autenticar na Pluggy (HTTP ${res.status}): ${errBody.slice(0, 200)}`);
  }

  const data = (await res.json()) as { apiKey?: string };
  if (!data.apiKey) {
    throw new Error("Pluggy não retornou apiKey na autenticação.");
  }

  cachedApiKey = {
    token: data.apiKey,
    expiresAt: now + 90 * 60 * 1000,
  };
  return data.apiKey;
}

async function pluggyGet<T>(path: string): Promise<T> {
  const apiKey = await getPluggyApiKey();
  const res = await fetch(`${PLUGGY_BASE_URL}${path}`, {
    method: "GET",
    headers: {
      "X-API-KEY": apiKey,
      Accept: "application/json",
    },
    cache: "no-store",
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Erro na API Pluggy (${path} -> HTTP ${res.status}): ${errBody.slice(0, 200)}`);
  }

  return (await res.json()) as T;
}

export async function fetchPluggyItem(itemId: string): Promise<PluggyItemResponse> {
  return pluggyGet<PluggyItemResponse>(`/items/${encodeURIComponent(itemId)}`);
}

export async function fetchPluggyAccounts(itemId: string): Promise<PluggyAccountResponse[]> {
  const data = await pluggyGet<{ results?: PluggyAccountResponse[] }>(
    `/accounts?itemId=${encodeURIComponent(itemId)}`
  );
  return data.results ?? [];
}

/**
 * Busca transações de uma conta Pluggy usando /v2/transactions (paginação por cursor).
 * Parâmetros aceitos na v2: accountId, dateFrom (YYYY-MM-DD), dateTo (YYYY-MM-DD), after.
 */
export async function fetchPluggyTransactions(
  accountId: string,
  options: { from: string; to?: string; maxPages?: number }
): Promise<PluggyTransactionResponse[]> {
  const maxPages = options.maxPages ?? 5;
  const collected: PluggyTransactionResponse[] = [];

  const initialQs = new URLSearchParams({
    accountId,
    dateFrom: options.from,
  });
  if (options.to) initialQs.set("dateTo", options.to);

  let nextPath: string | null = `/v2/transactions?${initialQs.toString()}`;

  for (let page = 0; page < maxPages && nextPath; page++) {
    const res: {
      results?: PluggyTransactionResponse[];
      next?: string | null;
    } = await pluggyGet(nextPath);

    if (res.results?.length) {
      collected.push(...res.results);
    }

    const rawNext = res.next?.trim();
    if (!rawNext) {
      nextPath = null;
    } else if (rawNext.startsWith("http://") || rawNext.startsWith("https://")) {
      const parsed = new URL(rawNext);
      nextPath = `${parsed.pathname}${parsed.search}`;
    } else if (rawNext.startsWith("/")) {
      nextPath = rawNext;
    } else if (rawNext.startsWith("?")) {
      nextPath = `/v2/transactions${rawNext}`;
    } else {
      const pageQs = new URLSearchParams(initialQs);
      pageQs.set("after", rawNext);
      nextPath = `/v2/transactions?${pageQs.toString()}`;
    }
  }

  return collected;
}
