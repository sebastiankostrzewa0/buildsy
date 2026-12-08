import { Resend } from "resend";

export interface SendEmailResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
}

/** true tylko gdy mamy klucz Resend i adres nadawcy — inaczej realna wysyłka nie ma jak zadziałać. */
export function isEmailSendingConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
}

export function isLikelyEmailAddress(contact: string): boolean {
  return /\S+@\S+\.\S+/.test(contact);
}

/**
 * Adres, na który dostawca odpowiada — zawiera zakodowane id OutreachMessage
 * (plus-addressing: `outreach+{id}@...`), żeby webhook mógł dopasować
 * przychodzącą odpowiedź do właściwego zapytania bez zgadywania po temacie.
 * Wymaga RESEND_REPLY_DOMAIN (subdomena z wpiętym Resend Inbound) —
 * bez tego używamy placeholdera, co i tak nie zadziała bez realnej domeny.
 */
export function buildReplyToAddress(outreachMessageId: number): string {
  const domain = process.env.RESEND_REPLY_DOMAIN || "reply.buildsy.example";
  return `outreach+${outreachMessageId}@${domain}`;
}

/**
 * Wyciąga id OutreachMessage z adresu plus-addressed, np.
 * "outreach+42@reply.buildsy.pl" -> 42. Zwraca null, jeśli nie pasuje.
 */
export function extractOutreachIdFromAddress(address: string): number | null {
  const match = address.match(/outreach\+(\d+)@/i);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isFinite(id) ? id : null;
}

/**
 * Realna wysyłka e-maila przez Resend. Zwraca `{ ok: false, error: "not_configured" }`
 * bez RESEND_API_KEY/RESEND_FROM_EMAIL — appka wtedy spada do symulacji
 * (patrz /api/outreach), dokładnie jak reszta integracji w tym projekcie.
 */
export async function sendRealEmail(params: {
  to: string;
  subject: string;
  body: string;
  outreachMessageId: number;
}): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;

  if (!apiKey || !from) {
    return { ok: false, error: "not_configured" };
  }

  try {
    const resend = new Resend(apiKey);
    const { data, error } = await resend.emails.send({
      from,
      to: params.to,
      replyTo: buildReplyToAddress(params.outreachMessageId),
      subject: params.subject,
      text: params.body,
    });

    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true, providerMessageId: data?.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Pobiera pełną treść odebranego e-maila (webhook `email.received` niesie
 * tylko metadane, bez treści) — patrz Resend: Emails > Receiving > get.
 */
export async function fetchReceivedEmailBody(
  emailId: string
): Promise<{ text: string | null; html: string | null } | null> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return null;

  try {
    const resend = new Resend(apiKey);
    const { data, error } = await resend.emails.receiving.get(emailId);
    if (error || !data) return null;
    return { text: data.text, html: data.html };
  } catch (err) {
    console.error("[emailChannel] Nie udało się pobrać treści odebranego e-maila:", err);
    return null;
  }
}
