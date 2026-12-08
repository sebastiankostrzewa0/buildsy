import type { Material } from "@prisma/client";
import { matchMaterial } from "./materialMatch";
import { semanticMatchMaterial } from "./semanticMatch";

// Dystans kosinusowy pgvector: 0 = identyczne. Dobrany empirycznie dla
// text-embedding-3-small na krótkich frazach branżowych.
const SEMANTIC_DISTANCE_THRESHOLD = 0.4;

export interface MaterialResolution {
  material: Material;
  /** "semantic" = embedding (działa cross-language), "keyword" = fallback po materials.keywords. */
  method: "semantic" | "keyword";
}

/**
 * Dopasowuje dowolny tekst (kategoria z LLM albo cała treść zapytania) do
 * materiału w bazie. Najpierw próbuje dopasowania semantycznego
 * (embeddingi — działa niezależnie od języka zapytania), a jeśli nie da
 * rady (brak klucza OpenAI, brak embeddingów w bazie, zbyt duży dystans),
 * wraca do dopasowania po słowach kluczowych.
 */
export async function resolveMaterial(
  text: string,
  materials: Material[]
): Promise<MaterialResolution | null> {
  if (text.trim()) {
    const semantic = await semanticMatchMaterial(text);
    if (semantic && semantic.distance <= SEMANTIC_DISTANCE_THRESHOLD) {
      const material = materials.find((m) => m.id === semantic.materialId);
      if (material) return { material, method: "semantic" };
    }
  }

  const keywordMatch = matchMaterial(text, materials);
  if (keywordMatch) return { material: keywordMatch.material, method: "keyword" };

  return null;
}
