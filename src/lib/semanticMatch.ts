import { db } from "./db";
import { embedText, toVectorLiteral } from "./embeddings";

export interface SemanticMatch {
  materialId: number;
  /** Dystans kosinusowy (pgvector `<=>`) — 0 = identyczne, 2 = przeciwne. */
  distance: number;
}

/**
 * Szuka materiału najbliższego semantycznie podanemu tekstowi, przez
 * pgvector (`embedding <=> zapytanie`). Zwraca `null`, jeśli nie ma klucza
 * OpenAI (patrz embedText) albo żaden materiał nie ma jeszcze embeddingu
 * (np. seedowano bez OPENAI_API_KEY) — wywołujący powinien wtedy spaść do
 * dopasowania po słowach kluczowych.
 */
export async function semanticMatchMaterial(
  text: string
): Promise<SemanticMatch | null> {
  const vector = await embedText(text);
  if (!vector) return null;

  const rows = await db.$queryRawUnsafe<{ id: number; distance: number }[]>(
    `SELECT id, (embedding <=> $1::vector) AS distance
     FROM materials
     WHERE embedding IS NOT NULL
     ORDER BY distance ASC
     LIMIT 1`,
    toVectorLiteral(vector)
  );

  if (rows.length === 0) return null;
  return { materialId: rows[0].id, distance: Number(rows[0].distance) };
}
