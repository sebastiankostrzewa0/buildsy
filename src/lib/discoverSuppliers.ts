import Anthropic from "@anthropic-ai/sdk";
import { extractJson } from "./anthropic";

export interface DiscoveredSupplier {
  name: string;
  city: string | null;
  phone: string | null;
  website: string | null;
  /** Strona, z której Claude wziął informację — do weryfikacji przez użytkownika. */
  sourceUrl: string | null;
}

export interface DiscoverSuppliersResult {
  suppliers: DiscoveredSupplier[];
  /** Komunikat dla użytkownika, gdy nic nie znaleziono albo wystąpił błąd — null przy sukcesie. */
  error: string | null;
}

const MODEL = "claude-sonnet-5";
const NO_RESULTS_FALLBACK_MESSAGE =
  "Nie udało się automatycznie wyszukać dostawców w sieci — dodaj dostawcę ręcznie poniżej.";

/**
 * Szuka REALNYCH hurtowni/składów budowlanych w okolicy podanej lokalizacji
 * przez wbudowane w Claude API wyszukiwanie w sieci (`web_search`). Wymaga:
 * - ANTHROPIC_API_KEY,
 * - włączonego web search dla organizacji w Anthropic Console (ustawienie
 *   administratora, nie da się tego zrobić samym kluczem API).
 * Bez tego zwraca pustą listę z czytelnym komunikatem błędu — appka dalej
 * działa, tylko bez automatycznego mapowania (dostawcę można dodać ręcznie).
 *
 * Uwaga: to realne zapytania do sieci (koszt ok. $10 / 1000 wyszukiwań +
 * tokeny) — wywołuj tylko na wyraźne działanie użytkownika (klik), nie przy
 * każdym wyszukiwaniu ofert.
 */
export async function discoverNearbySuppliers(params: {
  materialName: string;
  location: string;
}): Promise<DiscoverSuppliersResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return {
      suppliers: [],
      error:
        "Brak ANTHROPIC_API_KEY — automatyczne mapowanie dostawców wymaga Claude API z włączonym web search. Dodaj dostawcę ręcznie poniżej.",
    };
  }

  try {
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 1200,
      temperature: 0.2,
      tools: [
        {
          type: "web_search_20250305",
          name: "web_search",
          max_uses: 3,
          user_location: {
            type: "approximate",
            city: params.location,
            country: "PL",
          },
        },
      ],
      system:
        `Szukasz w sieci REALNYCH hurtowni/składów budowlanych sprzedających podany materiał, ` +
        `w okolicy podanej lokalizacji w Polsce. Użyj wyszukiwania w sieci, żeby znaleźć prawdziwe firmy ` +
        `(nie wymyślaj). Po zakończeniu wyszukiwania zwróć WYŁĄCZNIE JSON — tablicę maksymalnie 5 obiektów, ` +
        `bez markdown, bez code fence:\n` +
        `[{"name": string, "city": string|null, "phone": string|null, "website": string|null, "source_url": string|null}]\n` +
        `Jeśli nie znajdziesz nic konkretnego, zwróć pustą tablicę [].`,
      messages: [
        {
          role: "user",
          content: `Materiał: ${params.materialName}\nLokalizacja: ${params.location}, Polska`,
        },
      ],
    });

    const textBlocks = response.content.filter(
      (b) => b.type === "text"
    ) as Array<{ type: "text"; text: string }>;
    const lastText = textBlocks[textBlocks.length - 1]?.text;
    if (!lastText) {
      return { suppliers: [], error: NO_RESULTS_FALLBACK_MESSAGE };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(extractJson(lastText));
    } catch {
      return { suppliers: [], error: NO_RESULTS_FALLBACK_MESSAGE };
    }

    if (!Array.isArray(parsed)) {
      return { suppliers: [], error: NO_RESULTS_FALLBACK_MESSAGE };
    }

    const suppliers: DiscoveredSupplier[] = parsed
      .filter(
        (item): item is Record<string, unknown> =>
          typeof item === "object" && item !== null && typeof (item as any).name === "string"
      )
      .slice(0, 5)
      .map((item) => ({
        name: String(item.name),
        city: typeof item.city === "string" ? item.city : null,
        phone: typeof item.phone === "string" ? item.phone : null,
        website: typeof item.website === "string" ? item.website : null,
        sourceUrl: typeof item.source_url === "string" ? item.source_url : null,
      }));

    return {
      suppliers,
      error: suppliers.length === 0 ? "Nie znaleziono żadnych dostawców w okolicy — dodaj ręcznie poniżej." : null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[discoverSuppliers] Wyszukiwanie w sieci nie powiodło się:", message);

    const userMessage = message.toLowerCase().includes("not enabled")
      ? "Web search nie jest włączony dla tego klucza Anthropic (ustawienie administratora w Anthropic Console) — dodaj dostawcę ręcznie poniżej."
      : NO_RESULTS_FALLBACK_MESSAGE;

    return { suppliers: [], error: userMessage };
  }
}
