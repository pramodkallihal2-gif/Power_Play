/**
 * Pure in-web reminder helpers.
 * External notification APIs (WhatsApp, Twilio, SMTP, Resend, ntfy) are intentionally NOT called.
 * Retention & Auction away owners receive a live 20-second in-web countdown before AI takes over.
 */
export async function ensureExtraSchema(): Promise<void> {
  // No-op; schema is managed via Drizzle / Cloud SQL UpdateSchema.
}

export function normalizeWhatsappDigits(raw: string): string {
  return String(raw ?? '').replace(/[^\d]/g, '');
}

export function sanitizeNtfyTopic(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/^https?:\/\/ntfy\.sh\//i, '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
}
