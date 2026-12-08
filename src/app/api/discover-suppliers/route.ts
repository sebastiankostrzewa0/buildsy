import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { discoverNearbySuppliers } from "@/lib/discoverSuppliers";

/**
 * "Mapuj hurtownie w pobliżu" — szuka realnych dostawców w sieci (Claude
 * web search) i od razu MAPUJE ich do bazy (Supplier, source="agent_discovered",
 * contactStatus="new"), żeby katalog rósł trwale zamiast znikać po odświeżeniu
 * strony. Wywoływane tylko na wyraźne działanie użytkownika (klik) — patrz
 * koszt w lib/discoverSuppliers.ts.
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

    const suppliersWithIds = [];
    for (const candidate of result.suppliers) {
      // Odrzuć duplikat (ta sama nazwa + miasto, niezależnie od wielkości liter) —
      // żeby wielokrotne mapowanie tej samej okolicy nie mnożyło wpisów.
      const existing = await db.supplier.findFirst({
        where: {
          name: { equals: candidate.name, mode: "insensitive" },
          city: { equals: candidate.city ?? location, mode: "insensitive" },
        },
      });

      const supplier =
        existing ??
        (await db.supplier.create({
          data: {
            name: candidate.name,
            country: "PL",
            region: location,
            city: candidate.city ?? location,
            avgDeliveryDaysLocal: 3,
            avgDeliveryDaysNational: 5,
            source: "agent_discovered",
            contactStatus: "new",
          },
        }));

      suppliersWithIds.push({ ...candidate, supplierId: supplier.id });
    }

    return NextResponse.json({ suppliers: suppliersWithIds, error: result.error });
  } catch (err) {
    console.error("[api/discover-suppliers]", err);
    return NextResponse.json(
      { error: "Nie udało się wyszukać dostawców." },
      { status: 500 }
    );
  }
}
