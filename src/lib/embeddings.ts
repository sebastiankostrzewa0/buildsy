const MODEL = "text-embedding-3-small"; // 1536 wymiarów, wielojęzyczny
const EMBEDDING_DIMENSIONS = 1536;

export { EMBEDDING_DIMENSIONS };

/**
 * Generuje embedding tekstu przez OpenAI API. Zwraca `null` jeśli brak
 * OPENAI_API_KEY albo błąd sieci/API — wywołujący powinien wtedy użyć
 * dopasowania po słowach kluczowych (materials.keywords) jako fallbacku,
 * dokładnie tak jak /api/parse-query bez ANTHROPIC_API_KEY.
 */
export async function embedText(text: string): Promise<number[] | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || !text.trim()) return null;

  try {
    const response = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model: MODEL, input: text }),
    });

    if (!response.ok) {
      console.error(
        "[embeddings] OpenAI API zwróciło błąd:",
        response.status,
        await response.text()
      );
      return null;
    }

    const data = await response.json();
    const vector = data?.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS) {
      return null;
    }
    return vector;
  } catch (err) {
    console.error(
      "[embeddings] Wywołanie OpenAI nie powiodło się, przełączam na fallback po słowach kluczowych:",
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

/** Formatuje wektor do literału akceptowanego przez pgvector w SQL, np. "[0.1,0.2,...]". */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}
