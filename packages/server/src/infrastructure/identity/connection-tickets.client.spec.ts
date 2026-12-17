import { describe, expect, it } from "vitest";
import { ConnectionTickets } from "./connection-tickets.client";

describe("ConnectionTickets", () => {
  it("verifies a ticket for its session until its five-minute expiry", () => {
    let now = 1_000;
    const tickets = new ConnectionTickets(() => now);
    const ticket = tickets.issue("synthetic-session")?.value ?? "";
    expect(tickets.verify(ticket)).toBe("synthetic-session");
    now += 299_999;
    expect(tickets.verify(ticket)).toBe("synthetic-session");
    now += 1;
    expect(tickets.verify(ticket)).toBeNull();
  });

  it("reuses a ticket, caps issuance, and reclaims expired slots", () => {
    let now = 1000;
    const tickets = new ConnectionTickets(() => now);
    const first = tickets.issue("first", 2000);
    expect(first?.expiresAt).toBe(2000);
    expect(tickets.issue("first", 2000)).toBe(first);
    for (let index = 1; index < 1024; index += 1)
      expect(tickets.issue(String(index))).not.toBeNull();
    expect(tickets.issue("overflow")).toBeNull();
    now = 2000;
    tickets.prune();
    const next = tickets.issue("overflow");
    expect(next).not.toBeNull();
    tickets.invalidate("overflow");
    expect(tickets.verify(next?.value ?? "")).toBeNull();
  });

  it("rejects unknown, modified and malformed tickets", () => {
    const tickets = new ConnectionTickets(() => 1_000);
    const ticket = tickets.issue("synthetic-session")?.value ?? "";
    const other = new ConnectionTickets(() => 1_000);
    expect(other.verify(ticket)).toBeNull();
    expect(tickets.verify(`${ticket.slice(0, -1)}${ticket.endsWith("A") ? "B" : "A"}`)).toBeNull();
    expect(tickets.verify("")).toBeNull();
    expect(tickets.verify(`${ticket}.`)).toBeNull();
    expect(() => tickets.issue("")).toThrow(RangeError);
  });
});
