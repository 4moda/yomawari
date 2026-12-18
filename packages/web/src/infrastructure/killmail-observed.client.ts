import { z } from "zod";
import { latestSchema } from "./recent-kills.client";

const omitted = z.object({
  id: z.number().int(),
  sequence: z.number().int().nonnegative(),
  cursor: z.number().int().nonnegative().optional(),
  systemId: z.number().int(),
  occurredAt: z.iso.datetime(),
});

const observed = z
  .object({
    v: z.literal(1),
    type: z.literal("killmail.observed"),
    id: z.string(),
    at: z.iso.datetime(),
    names: latestSchema.shape.names,
    tickers: latestSchema.shape.tickers,
    killmails: z.array(
      latestSchema.shape.killmails.element.extend({ publishedAt: z.iso.datetime() }),
    ),
    omitted: z.array(omitted).optional(),
    replay: z.boolean().optional(),
  })
  .refine(({ killmails, omitted }) => {
    const records = [...killmails, ...(omitted ?? [])];
    return records.every(
      ({ cursor }) => (cursor !== undefined) === (records[0]?.cursor !== undefined),
    );
  });

export type KillmailObservedFrame = z.infer<typeof observed>;

export function hasPublicationOrder({ killmails, omitted }: KillmailObservedFrame): boolean {
  return killmails[0]?.cursor !== undefined || omitted?.[0]?.cursor !== undefined;
}

/** Decode a text WebSocket message; invalid and unsupported messages are ignored. */
export function decodeKillmailObserved(data: unknown): KillmailObservedFrame | null {
  if (typeof data !== "string") return null;
  try {
    const result = observed.safeParse(JSON.parse(data) as unknown);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
