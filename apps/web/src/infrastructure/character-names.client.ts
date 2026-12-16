import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { ReportedPilot } from "@yomawari/domain/intel/intel-report.value";
import { z } from "zod";

const responseSchema = z.object({
  pilotProfiles: z.array(
    z.object({ characterId: z.int().positive(), name: z.string().min(1).max(37) }),
  ),
});

/** Resolve candidate names only; callers keep messages and their metadata in the browser. */
export async function resolveCharacterNames(
  candidates: readonly string[],
  fetchFn: typeof fetch = fetch,
): Promise<ReadonlyMap<string, ReportedPilot>> {
  const wanted = new Map<string, string>();
  for (const candidate of candidates) {
    const name = candidate.trim().replace(/\s+/g, " ");
    if (name.length > 0 && name.length <= 37) wanted.set(name.toLowerCase(), name);
    if (wanted.size >= 50) break;
  }
  if (wanted.size === 0) return new Map();
  const query = new URLSearchParams();
  for (const name of wanted.values()) query.append("name", name);
  try {
    const response = await fetchFn(`/api/v1/characters?${query.toString()}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return new Map();
    const data = responseSchema.parse(await response.json());
    const result = new Map<string, ReportedPilot>();
    for (const profile of data.pilotProfiles) {
      const key = profile.name.toLowerCase();
      if (wanted.has(key))
        result.set(key, { id: toCharacterId(profile.characterId), name: profile.name });
    }
    return result;
  } catch {
    return new Map();
  }
}
