import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import type { ExtractedExpense, ExtractedInvoiceItem } from "@/types/database";

const ExtractedExpenseSchema = z.object({
  purchase_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().min(1),
  total_amount: z.coerce.number().positive(),
  card_name: z.string().min(1),
  person_name: z.string().min(1),
  installments: z.coerce.number().int().min(1).max(60).default(1),
  is_new_card_suggestion: z.boolean().optional().default(false),
});

const ExtractedInvoiceListSchema = z.object({
  items: z.array(
    z.object({
      purchase_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      description: z.string().min(1),
      amount: z.coerce.number(),
      installment_number: z.coerce.number().int().min(1).default(1),
      installment_total: z.coerce.number().int().min(1).default(1),
      is_credit_or_payment: z.boolean().optional().default(false),
    })
  ),
});

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Variável GEMINI_API_KEY não configurada no servidor.");
  }
  return new GoogleGenAI({ apiKey });
}

function cleanJsonResponse(raw: string): string {
  return raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

/**
 * Extrai um gasto a partir de texto livre (Web ou Telegram).
 * A IA atua estritamente como tradutor Text-to-JSON (sem cálculos matemáticos).
 */
export async function extractExpenseFromText(params: {
  text: string;
  cardNames: string[];
  personNames: string[];
  todayISO: string;
}): Promise<ExtractedExpense> {
  const ai = getGeminiClient();

  const systemPrompt = `Você é um extrator financeiro estrito (Text-to-JSON).
Retorne EXCLUSIVAMENTE um objeto JSON válido, sem markdown e sem explicações.
NÃO faça cálculos matemáticos de divisão de parcelas — retorne sempre o valor TOTAL da compra em "total_amount" e a quantidade inteira em "installments".

CARTÕES CADASTRADOS DO USUÁRIO:
${params.cardNames.map((n) => `- "${n}"`).join("\n")}

RESPONSÁVEIS CADASTRADOS DO USUÁRIO:
${params.personNames.map((n) => `- "${n}"`).join("\n")}

REGRAS:
1. "purchase_date": formato YYYY-MM-DD. Resolva "hoje", "ontem", "dia 15" usando a Data Atual (${params.todayISO}). Se não informado, use ${params.todayISO}.
2. "description": nome curto e claro do gasto/estabelecimento.
3. "total_amount": número float positivo representando o valor TOTAL da compra (ex: 150.50). Se o usuário disser "3x de 50", total_amount é 150.00? NÃO FAÇA CONTA se puder evitar — se ele disser "150 em 3x", total_amount é 150. Se ele só disser o valor da parcela como "parcela de 50 em 3x", aí retorne 150.00.
4. "card_name": escolha o nome EXATO da lista de cartões acima. Se o usuário citar explicitamente um banco/cartão que NÃO está na lista (ex: "Bradesco", "XP", "Inter"), retorne o nome citado (ex: "Bradesco") e marque "is_new_card_suggestion": true. Se nenhum cartão for mencionado, use o primeiro cartão de crédito da lista.
5. "person_name": escolha o nome EXATO da lista de responsáveis acima. Se não mencionado, use "Eu".
6. "installments": inteiro >= 1. Se não mencionado, use 1.

FORMATO JSON DE SAÍDA:
{
  "purchase_date": "YYYY-MM-DD",
  "description": "string",
  "total_amount": 0.00,
  "card_name": "string",
  "person_name": "string",
  "installments": 1,
  "is_new_card_suggestion": false
}`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: `${systemPrompt}\n\nMensagem do usuário: ${params.text}`,
    config: {
      responseMimeType: "application/json",
      temperature: 0.1,
    },
  });

  const text = response.text;
  if (!text) {
    throw new Error("O Gemini retornou uma resposta vazia.");
  }

  const parsed = JSON.parse(cleanJsonResponse(text));
  return ExtractedExpenseSchema.parse(parsed);
}

/**
 * Extrai lançamentos de uma fatura de cartão em PDF (ou imagem) via Gemini 2.5 Flash multimodal.
 */
export async function extractInvoiceFromDocument(params: {
  base64Data: string;
  mimeType: string;
  cardName: string;
  invoiceDueMonth: string; // YYYY-MM-01
}): Promise<ExtractedInvoiceItem[]> {
  const ai = getGeminiClient();

  const prompt = `Você é um extrator de faturas de cartão de crédito brasileiras.
Analise este documento de fatura do cartão "${params.cardName}" com vencimento em "${params.invoiceDueMonth.slice(0, 7)}".

Extraia TODOS os lançamentos/compras listados na fatura e retorne EXCLUSIVAMENTE um JSON no formato:
{
  "items": [
    {
      "purchase_date": "YYYY-MM-DD",
      "description": "Nome do estabelecimento (limpo, sem repetir o texto da parcela)",
      "amount": 123.45,
      "installment_number": 1,
      "installment_total": 1,
      "is_credit_or_payment": false
    }
  ]
}

REGRAS:
1. "purchase_date": converta datas da fatura (ex: "15/11" ou "15 NOV") para "YYYY-MM-DD" inferindo o ano correto com base no vencimento "${params.invoiceDueMonth}".
2. "amount": valor DA PARCELA cobrada nesta fatura (float positivo para compras; se for estorno/desconto/pagamento de fatura anterior, marque "is_credit_or_payment": true).
3. "installment_number" e "installment_total": se aparecer algo como "03/10", "3 de 10", "PARC 02/06", extraia 3 e 10. Se for compra à vista, use 1 e 1.
4. Ignore cabeçalhos, totais de fatura, limite de crédito e resumos informativos — extraia apenas as linhas de transações.`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        role: "user",
        parts: [
          {
            inlineData: {
              data: params.base64Data,
              mimeType: params.mimeType,
            },
          },
          { text: prompt },
        ],
      },
    ],
    config: {
      responseMimeType: "application/json",
      temperature: 0.1,
    },
  });

  const text = response.text;
  if (!text) {
    throw new Error("O Gemini não retornou itens ao ler a fatura.");
  }

  const parsed = JSON.parse(cleanJsonResponse(text));
  const validated = ExtractedInvoiceListSchema.parse(parsed);
  return validated.items;
}
