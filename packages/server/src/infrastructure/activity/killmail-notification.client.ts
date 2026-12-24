import { z } from "zod";

const id = z.number().int().positive();
const cursor = z.number().int().nonnegative();
const instant = z.iso.datetime();
const participant = z.object({
  characterId: id.nullable(),
  corporationId: id.nullable(),
  allianceId: id.nullable(),
  shipTypeId: id.nullable(),
  shipGroupId: id.nullable(),
});
const omitted = z.object({
  id,
  sequence: cursor,
  systemId: id,
  occurredAt: instant,
  cursor: cursor.optional(),
});
const frame = z.object({
  v: z.literal(1),
  type: z.literal("killmail.observed"),
  id: z.string(),
  at: instant,
  killmails: z.array(
    omitted.extend({
      publishedAt: instant,
      totalValue: z.number().nonnegative(),
      victim: participant,
      attackers: z.array(participant),
    }),
  ),
  names: z.record(z.string(), z.string()),
  tickers: z.record(z.string(), z.string()),
  omitted: z.array(omitted).optional(),
  replay: z.boolean().optional(),
});
export const systemHistorySchema = frame
  .pick({
    v: true,
    killmails: true,
    names: true,
    tickers: true,
  })
  .extend({ systemId: id, updatedAt: instant });

/** Raw SNS message delivery: only reserialize known public fields, never forward the queue body. */
export function decodeFanoutNotification(body: string): { id: string; bytes: Uint8Array } | null {
  if (Buffer.byteLength(body) > 30_000) throw new Error("Oversize notification");
  const value: unknown = JSON.parse(body);
  const header = z.object({ v: z.literal(1), type: z.string() }).parse(value);
  if (header.type !== "killmail.observed") return null;
  const parsed = frame.parse(value);
  const records = [...parsed.killmails, ...(parsed.omitted ?? [])];
  if (!records.every((x) => (x.cursor === undefined) === (records[0]?.cursor === undefined)))
    throw new Error("Mixed publication cursors");
  const bytes = Buffer.from(JSON.stringify(parsed));
  if (bytes.byteLength > 30_000) throw new Error("Oversize notification");
  return { id: parsed.id, bytes };
}
