import { extractJson, getClaudeTextResponse } from "./anthropic";

export interface OutreachDraft {
  subject: string;
  body: string;
}

export interface SimulatedReply {
  replyText: string;
  pricePerUnit: number;
  currency: string;
  inStock: boolean;
  estimatedDeliveryDays: number;
}

interface OutreachContext {
  materialName: string;
  unit: string;
  quantity: number | null;
  location: string | null;
  deadlineDescription: string | null;
  candidateName: string;
}

function formatQuantity(ctx: Pick<OutreachContext, "quantity" | "unit">): string {
  return ctx.quantity != null
    ? `${ctx.quantity} ${ctx.unit}`
    : `ilość do ustalenia (${ctx.unit})`;
}

/**
 * Szkicuje e-mail z zapytaniem ofertowym do kandydata na dostawcę, w imieniu
 * klienta Buildsy. Bez ANTHROPIC_API_KEY używa statycznego szablonu — appka
 * działa też bez klucza, dokładnie jak /api/parse-query.
 */
export async function draftOutreachEmail(ctx: OutreachContext): Promise<OutreachDraft> {
  const qtyText = formatQuantity(ctx);
  const fallback: OutreachDraft = {
    subject: `Zapytanie ofertowe — ${ctx.materialName}`,
    body:
      `Dzień dobry,\n\n` +
      `W imieniu klienta Buildsy proszę o przesłanie oferty na:\n` +
      `${ctx.materialName}, ${qtyText}` +
      `${ctx.location ? `, dostawa: ${ctx.location}` : ""}` +
      `${ctx.deadlineDescription ? `, termin: ${ctx.deadlineDescription}` : ""}.\n\n` +
      `Proszę o informację o cenie, dostępności i szacowanym czasie dostawy.\n\n` +
      `Pozdrawiam,\nBuildsy (agent zakupowy klienta)`,
  };

  const text = await getClaudeTextResponse({
    system:
      `Piszesz krótki, rzeczowy e-mail z zapytaniem ofertowym (RFQ) do hurtowni materiałów budowlanych, ` +
      `w imieniu platformy Buildsy działającej jako agent zakupowy klienta. ` +
      `Zwróć WYŁĄCZNIE obiekt JSON (bez markdown, bez code fence): {"subject": string, "body": string}.`,
    userMessage:
      `Materiał: ${ctx.materialName}\n` +
      `Ilość: ${qtyText}\n` +
      `Lokalizacja dostawy: ${ctx.location ?? "nieokreślona"}\n` +
      `Termin: ${ctx.deadlineDescription ?? "nieokreślony"}\n` +
      `Adresat: ${ctx.candidateName}`,
    maxTokens: 400,
    temperature: 0.4,
  });

  if (!text) return fallback;

  try {
    const parsed = JSON.parse(extractJson(text));
    if (typeof parsed.subject === "string" && typeof parsed.body === "string") {
      return { subject: parsed.subject, body: parsed.body };
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * SYMULUJE odpowiedź dostawcy — nie wysyła niczego naprawdę (prototyp nie ma
 * jeszcze realnej integracji z e-mailem/WhatsAppem dostawców). Liczby
 * (cena/dostępność/czas dostawy) są losowane wokół `referencePrice`, a Claude
 * (jeśli dostępny) tylko ubiera je w naturalny tekst — dzięki temu dane i
 * treść są zawsze spójne, niezależnie od tego, czy LLM jest dostępny.
 */
export async function simulateSupplierReply(
  ctx: OutreachContext & { referencePrice: number; currency: string }
): Promise<SimulatedReply> {
  const variance = (Math.random() - 0.5) * 0.12; // ±6%
  const pricePerUnit = Math.round(ctx.referencePrice * (1 + variance) * 100) / 100;
  const inStock = Math.random() > 0.15;
  const estimatedDeliveryDays = inStock
    ? Math.round(2 + Math.random() * 3)
    : Math.round(5 + Math.random() * 4);

  const qtyText = formatQuantity(ctx);
  const fallbackReply =
    `Dzień dobry,\n\n` +
    `Potwierdzam dostępność: ${ctx.materialName}, ${qtyText}.\n` +
    `Cena: ${pricePerUnit.toLocaleString("pl-PL", { minimumFractionDigits: 2 })} ${ctx.currency} / ${ctx.unit}.\n` +
    `Dostępność: ${inStock ? "na stanie" : "na zamówienie"}.\n` +
    `Czas dostawy: ok. ${estimatedDeliveryDays} dni.\n\n` +
    `Pozdrawiam`;

  const text = await getClaudeTextResponse({
    system:
      `SYMULUJESZ krótką, naturalnie brzmiącą odpowiedź e-mail pracownika hurtowni materiałów ` +
      `budowlanych na zapytanie ofertowe. To jest symulacja do demo/prototypu — nie prawdziwy ` +
      `dostawca. Użyj DOKŁADNIE podanych liczb (nie zmieniaj ich). Zwróć sam tekst e-maila, bez JSON, bez markdown.`,
    userMessage:
      `Materiał: ${ctx.materialName}\n` +
      `Ilość: ${qtyText}\n` +
      `Cena do użycia: ${pricePerUnit} ${ctx.currency} / ${ctx.unit}\n` +
      `Dostępność do użycia: ${inStock ? "na stanie" : "na zamówienie"}\n` +
      `Czas dostawy do użycia: ${estimatedDeliveryDays} dni\n` +
      `Nadawca (nazwa firmy): ${ctx.candidateName}`,
    maxTokens: 300,
    temperature: 0.6,
  });

  return {
    replyText: text?.trim() || fallbackReply,
    pricePerUnit,
    currency: ctx.currency,
    inStock,
    estimatedDeliveryDays,
  };
}
