import { describe, expect, it } from "vitest";
import { ConnectionTickets } from "./connection-tickets.client";

describe("ConnectionTickets", () => {
  it("verifies a ticket for its session until its five-minute expiry", () => {
    let now = 1_000;
    const tickets = new ConnectionTickets(() => now);
    const ticket = tickets.issue("synthetic-session");
    expect(tickets.verify(ticket)).toBe("synthetic-session");
    now += 299_999;
    expect(tickets.verify(ticket)).toBe("synthetic-session");
    now += 1;
    expect(tickets.verify(ticket)).toBeNull();
  });

  it("rejects unknown, modified and malformed tickets", () => {
    const tickets = new ConnectionTickets(() => 1_000);
    const ticket = tickets.issue("synthetic-session");
    const other = new ConnectionTickets(() => 1_000);
    expect(other.verify(ticket)).toBeNull();
    expect(tickets.verify(`${ticket.slice(0, -1)}${ticket.endsWith("A") ? "B" : "A"}`)).toBeNull();
    expect(tickets.verify("")).toBeNull();
    expect(tickets.verify(`${ticket}.`)).toBeNull();
    expect(() => tickets.issue("")).toThrow(RangeError);
  });
});
