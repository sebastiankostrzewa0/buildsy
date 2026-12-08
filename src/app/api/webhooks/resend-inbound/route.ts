import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { db } from "@/lib/db";
import { extractOutreachIdFromAddress, fetchReceivedEmailBody } from "@/lib/emailChannel";
import { parseSupplierReply } from "@/lib/parseSupplierReply";

/** Prosty strip tagów HTML — używany tylko gdy dostawca odpisał w HTML bez wersji tekstowej. */
function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Webhook Resend `email.received` — odbiera REALNĄ odpowiedź dostawcy na
 * zapytanie wysłane przez /api/outreach. Dopasowanie po adresie zwrotnym
 * `outreach+{id}@...` (plus-addressing), nie po temacie/Message-ID — mniej
 * podatne na "Re: Re: Fwd:" i mangling nagłówków przez klienty pocztowe.
 *
 * Wymaga RESEND_WEBHOOK_SECRET skonfigurowanego w Resend Console (Webhooks →
 * ten endpoint → event `email.received`) — bez weryfikacji podpisu NIE
 * przetwarzamy danych, bo przyszłyby z dowolnego źródła, nie tylko z Resend.
 */
export async function POST(req: NextRequest) {
  const webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
  if (!webhookSecret || !process.env.RESEND_API_KEY) {
    console.warn(
      "[webhooks/resend-inbound] Brak RESEND_WEBHOOK_SECRET/RESEND_API_KEY — nie da się zweryfikować ani przetworzyć webhooka."
    );
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const rawBody = await req.text();
  const svixId = req.headers.get("svix-id");
  const svixTimestamp = req.headers.get("svix-timestamp");
  const svixSignature = req.headers.get("svix-signature");

  if (!svixId || !svixTimestamp || !svixSignature) {
    return NextResponse.json({ error: "missing_signature_headers" }, { status: 400 });
  }

  let event;
  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    event = resend.webhooks.verify({
      payload: rawBody,
      headers: { id: svixId, timestamp: svixTimestamp, signature: svixSignature },
      webhookSecret,
    });
  } catch (err) {
    console.error("[webhooks/resend-inbound] Weryfikacja podpisu nie powiodła się:", err);
    return NextResponse.json({ error: "invalid_signature" }, { status: 400 });
  }

  if (event.type !== "email.received") {
    // Ignorujemy inne typy zdarzeń (delivered, bounced, itd.) — ten endpoint
    // obsługuje tylko odpowiedzi, reszta nie jest jeszcze potrzebna.
    return NextResponse.json({ ignored: event.type });
  }

  try {
    const toAddresses = event.data.to ?? [];
    const outreachId = toAddresses
      .map(extractOutreachIdFromAddress)
      .find((id): id is number => id !== null);

    if (outreachId === null || outreachId === undefined) {
      return NextResponse.json({ ignored: "no_matching_outreach_address" });
    }

    const outreachMessage = await db.outreachMessage.findUnique({
      where: { id: outreachId },
      include: { material: true, supplier: true },
    });

    if (!outreachMessage) {
      return NextResponse.json({ ignored: "outreach_message_not_found" });
    }
    if (outreachMessage.status === "replied") {
      // Idempotencja — Resend może dostarczyć ten sam webhook więcej niż raz.
      return NextResponse.json({ ignored: "already_replied" });
    }

    const body = await fetchReceivedEmailBody(event.data.email_id);
    const replyText = body?.text?.trim() || (body?.html ? stripHtml(body.html) : "");

    if (!replyText) {
      console.warn(
        `[webhooks/resend-inbound] Odebrano odpowiedź na outreach #${outreachId}, ale bez treści do odczytania.`
      );
      await db.outreachMessage.update({
        where: { id: outreachId },
        data: { status: "failed", repliedAt: new Date() },
      });
      return NextResponse.json({ ok: true, note: "empty_body" });
    }

    const existingOffers = await db.offer.findMany({
      where: { materialId: outreachMessage.materialId },
      select: { currency: true },
      take: 1,
    });
    const defaultCurrency = existingOffers[0]?.currency ?? "PLN";

    const parsed = await parseSupplierReply({
      replyText,
      materialName: outreachMessage.material.name,
      unit: outreachMessage.material.unit,
      defaultCurrency,
    });

    const now = new Date();

    await db.outreachMessage.update({
      where: { id: outreachId },
      data: {
        replyBody: replyText,
        isSimulated: false,
        repliedAt: now,
        status: "replied",
      },
    });

    if (outreachMessage.supplierId) {
      await db.supplier.update({
        where: { id: outreachMessage.supplierId },
        data: { contactStatus: "replied" },
      });
    }

    if (parsed.hasEnoughDataForOffer && parsed.pricePerUnit && outreachMessage.supplierId) {
      await db.offer.create({
        data: {
          supplierId: outreachMessage.supplierId,
          materialId: outreachMessage.materialId,
          pricePerUnit: parsed.pricePerUnit,
          currency: parsed.currency ?? defaultCurrency,
          inStock: parsed.inStock ?? true,
          source: "agent_outreach",
        },
      });
    } else {
      console.warn(
        `[webhooks/resend-inbound] Odpowiedź na outreach #${outreachId} nie zawierała rozpoznawalnej ceny — zapisano treść, nie utworzono oferty. Wymaga ręcznego przejrzenia.`
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[webhooks/resend-inbound]", err);
    // 200 mimo błędu, żeby Resend nie wpadł w pętlę ponawiania webhooka dla
    // zdarzenia, którego i tak nie da się już poprawnie przetworzyć.
    return NextResponse.json({ ok: false, error: "processing_error" });
  }
}
