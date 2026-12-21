import type { AttachmentRef, Notifier } from './types.js';

/**
 * Multi-adapter notification routing (Phase 6).
 *
 * The engine notifies by conversation key; each channel adapter
 * registers itself for the conversations it has seen, and deliveries
 * fall back to a no-op notifier (API-only operation) for unknown keys.
 * Replaces the single mutable notifier holder in `app.ts`, which a
 * second channel would have overwritten.
 */
export class NotifierRegistry implements Notifier {
  private readonly byKey = new Map<string, Notifier>();

  constructor(private readonly fallback: Notifier) {}

  register(conversationKey: string, notifier: Notifier): void {
    this.byKey.set(conversationKey, notifier);
  }

  unregister(conversationKey: string): void {
    this.byKey.delete(conversationKey);
  }

  /** Drop every route pointing at `notifier` (e.g. on adapter stop). */
  unregisterNotifier(notifier: Notifier): void {
    for (const [key, value] of this.byKey) {
      if (value === notifier) this.byKey.delete(key);
    }
  }

  private route(conversationKey: string): Notifier {
    return this.byKey.get(conversationKey) ?? this.fallback;
  }

  async sendAck(conversationKey: string, text: string): Promise<void> {
    await this.route(conversationKey).sendAck(conversationKey, text);
  }
  async sendProgress(conversationKey: string, text: string): Promise<void> {
    await this.route(conversationKey).sendProgress(conversationKey, text);
  }
  async sendResult(conversationKey: string, text: string): Promise<void> {
    await this.route(conversationKey).sendResult(conversationKey, text);
  }
  async sendMedia(
    conversationKey: string,
    text: string,
    attachments: readonly AttachmentRef[],
  ): Promise<void> {
    const target = this.route(conversationKey);
    if (target.sendMedia) await target.sendMedia(conversationKey, text, attachments);
    else await target.sendResult(conversationKey, text);
  }
  async sendError(conversationKey: string, text: string): Promise<void> {
    await this.route(conversationKey).sendError(conversationKey, text);
  }
}
