import { NextRequest, NextResponse } from "next/server";
import { discoverNearbySuppliers } from "@/lib/discoverSuppliers";

/**
 * "Mapuj hurtownie w pobliżu" — szuka realnych dostawców w sieci (Claude
 * web search). Wywoływane tylko na wyraźne działanie użytkownika (klik) —
 * patrz koszt w lib/discoverSuppliers.ts.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const materialName = typeof body?.material_name === "string" ? body.material_name.trim() : "";
    const location = typeof body?.location === "string" ? body.location.trim() : "";

    if (!materialName) {
      return NextResponse.json(
        { error: "Pole 'material_name' jest wymagane." },
        { status: 400 }
      );
    }
    if (!location) {
      return NextResponse.json(
        { error: "Podaj lokalizację, w okolicy której agent ma szukać dostawców." },
        { status: 400 }
      );
    }

    const result = await discoverNearbySuppliers({ materialName, location });
    return NextResponse.json(result);
  } catch (err) {
    console.error("[api/discover-suppliers]", err);
    return NextResponse.json(
      { error: "Nie udało się wyszukać dostawców." },
      { status: 500 }
    );
  }
}
