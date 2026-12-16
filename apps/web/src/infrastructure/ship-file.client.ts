import { z } from "zod";

const shipFile = z.object({
  formatVersion: z.literal(1),
  sde: z.object({ buildNumber: z.number(), releaseDate: z.string() }),
  ships: z.array(
    z.object({
      id: z.int().positive(),
      groupId: z.int().positive(),
      names: z.object({
        en: z.string().min(1),
        ja: z.string().optional(),
        zh: z.string().optional(),
      }),
    }),
  ),
});

/** Ship names for createIntelDictionary, read from the static SDE file. */
export async function loadShips(fetchFn: typeof fetch = fetch) {
  const response = await fetchFn("/data/ships.json", { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error("Could not load ship data");
  const file = shipFile.parse(await response.json());
  return file.ships.map(({ id, groupId, names }) => ({
    id,
    groupId,
    names: [names.en, names.ja, names.zh],
  }));
}
