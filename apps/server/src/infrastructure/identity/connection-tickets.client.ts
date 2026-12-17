import { randomBytes } from "node:crypto";

const LIFETIME_MS = 5 * 60 * 1000;

/** Process-local connection tickets. Restarting the server invalidates outstanding tickets. */
export class ConnectionTickets {
  private readonly tickets = new Map<string, { sessionId: string; expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  issue(sessionId: string): string {
    if (sessionId === "") throw new RangeError("Session id must not be empty");
    const now = this.now();
    for (const [ticket, entry] of this.tickets) {
      if (entry.expiresAt <= now) this.tickets.delete(ticket);
    }
    const ticket = randomBytes(32).toString("base64url");
    this.tickets.set(ticket, { sessionId, expiresAt: now + LIFETIME_MS });
    return ticket;
  }

  /** Returns the session key only while the ticket is valid. */
  verify(ticket: string): string | null {
    if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) return null;
    const entry = this.tickets.get(ticket);
    if (entry === undefined) return null;
    if (entry.expiresAt <= this.now()) {
      this.tickets.delete(ticket);
      return null;
    }
    return entry.sessionId;
  }
}
