import { extractJson, getClaudeTextResponse } from "./anthropic";

export interface ParsedSupplierReply {
  pricePerUnit: number | null;
  currency: string | null;
  inStock: boolean | null;
  estimatedDeliveryDays: number | null;
  /** true tylko gdy udało się wyciągnąć przynajmniej cenę — inaczej nie twórz oferty z domysłów. */
  hasEnoughDataForOffer: boolean;
}

/**
 * Parsuje REALNĄ odpowiedź dostawcy (wolny tekst e-maila) na strukturalne
 * pola oferty. W przeciwieństwie do outreach.ts (które GENERUJE symulowaną
 * odpowiedź z góry znanymi liczbami), to parsuje nieznany, prawdziwy tekst —
 * więc każde pole może się nie znaleźć. Nie zgaduje: brak ceny w tekście =
 * `hasEnoughDataForOffer: false`, wywołujący nie powinien wtedy tworzyć Offer,
 * tylko zapisać surową odpowiedź do ręcznego przejrzenia.
 */
export async function parseSupplierReply(params: {
  replyText: string;
  materialName: string;
  unit: string;
  defaultCurrency: string;
}): Promise<ParsedSupplierReply> {
  const empty: ParsedSupplierReply = {
    pricePerUnit: null,
    currency: null,
    inStock: null,
    estimatedDeliveryDays: null,
    hasEnoughDataForOffer: false,
  };

  const text = await getClaudeTextResponse({
    system:
      `Czytasz prawdziwą odpowiedź e-mail od hurtowni materiałów budowlanych na zapytanie ofertowe. ` +
      `Wyciągnij z niej TYLKO to, co faktycznie tam jest — nie zgaduj i nie dopowiadaj. ` +
      `Zwróć WYŁĄCZNIE JSON, bez markdown, bez code fence:\n` +
      `{"price_per_unit": number|null, "currency": string|null, "in_stock": boolean|null, "estimated_delivery_days": number|null}\n` +
      `Jeśli jakiejś informacji nie ma w tekście, użyj null dla tego pola — nie wymyślaj liczby.`,
    userMessage:
      `Materiał: ${params.materialName} (jednostka: ${params.unit})\n` +
      `Domyślna waluta jeśli nie podano: ${params.defaultCurrency}\n\n` +
      `Treść odpowiedzi dostawcy:\n${params.replyText}`,
    maxTokens: 300,
    temperature: 0,
  });

  if (!text) return empty;

  try {
    const parsed = JSON.parse(extractJson(text));
    const pricePerUnit =
      typeof parsed.price_per_unit === "number" && parsed.price_per_unit > 0
        ? parsed.price_per_unit
        : null;

    return {
      pricePerUnit,
      currency: typeof parsed.currency === "string" ? parsed.currency : null,
      inStock: typeof parsed.in_stock === "boolean" ? parsed.in_stock : null,
      estimatedDeliveryDays:
        typeof parsed.estimated_delivery_days === "number"
          ? parsed.estimated_delivery_days
          : null,
      hasEnoughDataForOffer: pricePerUnit !== null,
    };
  } catch {
    return empty;
  }
}
