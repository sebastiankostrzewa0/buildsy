import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { draftOutreachEmail, simulateSupplierReply } from "@/lib/outreach";
import {
  isEmailSendingConfigured,
  isLikelyEmailAddress,
  sendRealEmail,
} from "@/lib/emailChannel";

interface OutreachRequestBody {
  material_id: number;
  quantity?: number | null;
  location?: string | null;
  deadline_description?: string | null;
  candidate_name: string;
  candidate_contact: string;
  /** Opcjonalnie: id dostawcy już zmapowanego przez /api/discover-suppliers — unika duplikowania Supplier. */
  supplier_id?: number | null;
  query_id?: number | null;
}

/**
 * "Agent wysyła zapytanie". Jeśli kontakt wygląda na e-mail I jest
 * skonfigurowany RESEND_API_KEY/RESEND_FROM_EMAIL — wysyła REALNEGO e-maila
 * (przez Resend) i NIE tworzy jeszcze oferty: czekamy na prawdziwą odpowiedź
 * dostawcy, którą odbierze /api/webhooks/resend-inbound. W każdym innym
 * wypadku (brak konfiguracji, kontakt telefoniczny, błąd wysyłki) wraca do
 * symulacji jak dotąd — appka działa bez Resend dokładnie tak samo jak bez
 * ANTHROPIC_API_KEY/OPENAI_API_KEY. Patrz lib/outreach.ts, lib/emailChannel.ts.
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
    const existingSupplierId =
      body.supplier_id != null && Number.isFinite(Number(body.supplier_id))
        ? Number(body.supplier_id)
        : null;

    const outreachCtx = {
      materialName: material.name,
      unit: material.unit,
      quantity,
      location,
      deadlineDescription,
      candidateName,
    };

    const draft = await draftOutreachEmail(outreachCtx);

    // Dostawca: użyj już zmapowanego (z discover-suppliers) albo stwórz nowego.
    // Region/miasto kandydata przy ręcznym wpisie nie są znane — zakładamy
    // lokalizację z zapytania klienta, bo to tam agent by go szukał.
    const supplier = existingSupplierId
      ? await db.supplier.findUnique({ where: { id: existingSupplierId } })
      : await db.supplier.create({
          data: {
            name: candidateName,
            country: "PL",
            region: location ?? "nieznany region",
            city: location ?? "nieznane miasto",
            avgDeliveryDaysLocal: 3,
            avgDeliveryDaysNational: 5,
            source: "agent_outreach",
            contactStatus: "new",
          },
        });

    if (!supplier) {
      return NextResponse.json(
        { error: "Nie znaleziono wskazanego dostawcy (supplier_id)." },
        { status: 404 }
      );
    }

    // Tworzymy OutreachMessage NAJPIERW (bez wyniku), żeby mieć jego id do
    // zbudowania adresu zwrotnego outreach+{id}@... na realną wysyłkę.
    let outreachMessage = await db.outreachMessage.create({
      data: {
        materialId: material.id,
        supplierId: supplier.id,
        queryId,
        channel: "email",
        candidateName,
        candidateContact,
        draftSubject: draft.subject,
        draftBody: draft.body,
        toEmail: isLikelyEmailAddress(candidateContact) ? candidateContact : null,
        status: "drafted",
      },
    });

    const canAttemptRealSend =
      isLikelyEmailAddress(candidateContact) && isEmailSendingConfigured();

    if (canAttemptRealSend) {
      const sendResult = await sendRealEmail({
        to: candidateContact,
        subject: draft.subject,
        body: draft.body,
        outreachMessageId: outreachMessage.id,
      });

      if (sendResult.ok) {
        const now = new Date();
        outreachMessage = await db.outreachMessage.update({
          where: { id: outreachMessage.id },
          data: {
            status: "sent",
            sentAt: now,
            providerMessageId: sendResult.providerMessageId,
          },
        });
        await db.supplier.update({
          where: { id: supplier.id },
          data: { contactStatus: "contacted", lastContactedAt: now },
        });

        return NextResponse.json({
          mode: "sent",
          outreach_message_id: outreachMessage.id,
          draft,
          supplier: { id: supplier.id, name: supplier.name },
          awaiting_reply: true,
        });
      }

      console.warn(
        "[api/outreach] Realna wysyłka nie powiodła się, przełączam na symulację:",
        sendResult.error
      );
    }

    // Fallback: symulacja (brak Resend, kontakt telefoniczny, albo błąd wysyłki).
    const existingOffers = await db.offer.findMany({
      where: { materialId },
      select: { pricePerUnit: true, currency: true },
    });
    const referencePrice =
      existingOffers.length > 0
        ? existingOffers.reduce((sum, o) => sum + o.pricePerUnit, 0) / existingOffers.length
        : 100;
    const currency = existingOffers[0]?.currency ?? "PLN";

    const reply = await simulateSupplierReply({
      ...outreachCtx,
      referencePrice,
      currency,
    });

    await db.supplier.update({
      where: { id: supplier.id },
      data: {
        avgDeliveryDaysLocal: reply.estimatedDeliveryDays,
        avgDeliveryDaysNational: reply.estimatedDeliveryDays + 2,
        contactStatus: "contacted",
        lastContactedAt: new Date(),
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

    outreachMessage = await db.outreachMessage.update({
      where: { id: outreachMessage.id },
      data: {
        replyBody: reply.replyText,
        isSimulated: true,
        status: "simulated",
      },
    });

    return NextResponse.json({
      mode: "simulated",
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
