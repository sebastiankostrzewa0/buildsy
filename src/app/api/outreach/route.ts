import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { draftOutreachEmail, simulateSupplierReply } from "@/lib/outreach";

interface OutreachRequestBody {
  material_id: number;
  quantity?: number | null;
  location?: string | null;
  deadline_description?: string | null;
  candidate_name: string;
  candidate_contact: string;
  query_id?: number | null;
}

/**
 * "Agent wysyła zapytanie" — PROTOTYP: nie wysyła naprawdę e-maila/WhatsAppa
 * (brak integracji z realnym kanałem i realnym dostawcą w tym demie).
 * Szkicuje RFQ przez Claude, SYMULUJE odpowiedź dostawcy i na jej podstawie
 * tworzy nowego Supplier+Offer oznaczone source="agent_outreach", żeby były
 * wyraźnie odróżnialne od danych z seeda. Patrz lib/outreach.ts.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Partial<OutreachRequestBody>;

    const materialId = Number(body.material_id);
    const candidateName = body.candidate_name?.trim();
    const candidateContact = body.candidate_contact?.trim();

    if (!materialId || !Number.isFinite(materialId)) {
      return NextResponse.json(
        { error: "Pole 'material_id' jest wymagane." },
        { status: 400 }
      );
    }
    if (!candidateName) {
      return NextResponse.json(
        { error: "Podaj nazwę dostawcy, do którego agent ma wysłać zapytanie." },
        { status: 400 }
      );
    }
    if (!candidateContact) {
      return NextResponse.json(
        { error: "Podaj kontakt (e-mail lub telefon) dostawcy." },
        { status: 400 }
      );
    }

    const material = await db.material.findUnique({ where: { id: materialId } });
    if (!material) {
      return NextResponse.json(
        { error: "Nie znaleziono materiału." },
        { status: 404 }
      );
    }

    const quantity = typeof body.quantity === "number" ? body.quantity : null;
    const location = body.location?.trim() || null;
    const deadlineDescription = body.deadline_description ?? null;
    const queryId =
      body.query_id != null && Number.isFinite(Number(body.query_id))
        ? Number(body.query_id)
        : null;

    const existingOffers = await db.offer.findMany({
      where: { materialId },
      select: { pricePerUnit: true, currency: true },
    });
    const referencePrice =
      existingOffers.length > 0
        ? existingOffers.reduce((sum, o) => sum + o.pricePerUnit, 0) / existingOffers.length
        : 100;
    const currency = existingOffers[0]?.currency ?? "PLN";

    const outreachCtx = {
      materialName: material.name,
      unit: material.unit,
      quantity,
      location,
      deadlineDescription,
      candidateName,
    };

    const draft = await draftOutreachEmail(outreachCtx);
    const reply = await simulateSupplierReply({
      ...outreachCtx,
      referencePrice,
      currency,
    });

    // Region/miasto kandydata nie są znane (tylko nazwa + kontakt) — zakładamy
    // lokalizację z zapytania klienta, bo to właśnie tam agent by go szukał.
    const supplier = await db.supplier.create({
      data: {
        name: candidateName,
        country: "PL",
        region: location ?? "nieznany region",
        city: location ?? "nieznane miasto",
        avgDeliveryDaysLocal: reply.estimatedDeliveryDays,
        avgDeliveryDaysNational: reply.estimatedDeliveryDays + 2,
        source: "agent_outreach",
      },
    });

    const offer = await db.offer.create({
      data: {
        supplierId: supplier.id,
        materialId: material.id,
        pricePerUnit: reply.pricePerUnit,
        currency: reply.currency,
        inStock: reply.inStock,
        stockQty: reply.inStock ? Math.round(20 + Math.random() * 280) : 0,
        source: "agent_outreach",
      },
    });

    const outreachMessage = await db.outreachMessage.create({
      data: {
        materialId: material.id,
        supplierId: supplier.id,
        queryId,
        channel: "email",
        candidateName,
        candidateContact,
        draftSubject: draft.subject,
        draftBody: draft.body,
        simulatedReply: reply.replyText,
        status: "replied",
      },
    });

    return NextResponse.json({
      outreach_message_id: outreachMessage.id,
      draft,
      simulated_reply: reply.replyText,
      supplier: { id: supplier.id, name: supplier.name },
      offer: {
        id: offer.id,
        price_per_unit: offer.pricePerUnit,
        currency: offer.currency,
        in_stock: offer.inStock,
        estimated_delivery_days: reply.estimatedDeliveryDays,
      },
      is_simulation: true,
    });
  } catch (err) {
    console.error("[api/outreach]", err);
    return NextResponse.json(
      { error: "Nie udało się wysłać zapytania do dostawcy." },
      { status: 500 }
    );
  }
}
