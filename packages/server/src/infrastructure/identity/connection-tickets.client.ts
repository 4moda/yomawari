import { randomBytes } from "node:crypto";

const LIFETIME_MS = 5 * 60 * 1000;
const MAX_TICKETS = 1024;

interface Ticket {
  readonly value: string;
  readonly expiresAt: number;
  readonly binding: string;
}

/** One short-lived connection ticket per session, kept only in this process. */
export class ConnectionTickets {
  private readonly bySession = new Map<string, Ticket>();
  private readonly byValue = new Map<string, string>();

  constructor(private readonly now: () => number = Date.now) {}

  issue(sessionId: string, sessionExpiresAt = Infinity, binding = ""): Ticket | null {
    if (sessionId === "") throw new RangeError("Session id must not be empty");
    const now = this.now();
    if (sessionExpiresAt <= now) return null;
    const existing = this.bySession.get(sessionId);
    if (existing !== undefined) {
      if (
        existing.expiresAt > now &&
        existing.expiresAt <= sessionExpiresAt &&
        existing.binding === binding
      )
        return existing;
      this.invalidate(sessionId);
    }
    if (this.bySession.size >= MAX_TICKETS) return null;
    const ticket = {
      binding,
      value: randomBytes(32).toString("base64url"),
      expiresAt: Math.min(now + LIFETIME_MS, sessionExpiresAt),
    };
    this.bySession.set(sessionId, ticket);
    this.byValue.set(ticket.value, sessionId);
    return ticket;
  }

  verify(value: string, binding?: string): string | null {
    const sessionId = this.byValue.get(value);
    if (sessionId === undefined) return null;
    const ticket = this.bySession.get(sessionId);
    if (ticket === undefined || ticket.expiresAt <= this.now()) {
      this.invalidate(sessionId);
      return null;
    }
    return binding === undefined || ticket.binding === binding ? sessionId : null;
  }

  invalidate(sessionId: string): void {
    const ticket = this.bySession.get(sessionId);
    if (ticket === undefined) return;
    this.byValue.delete(ticket.value);
    this.bySession.delete(sessionId);
  }

  prune(): void {
    const now = this.now();
    for (const [sessionId, ticket] of this.bySession) {
      if (ticket.expiresAt <= now) this.invalidate(sessionId);
    }
  }

  clear(): void {
    this.byValue.clear();
    this.bySession.clear();
  }
}
