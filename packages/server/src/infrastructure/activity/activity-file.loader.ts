import { ACTIVITY_FORMAT_VERSION, type ActivityFile } from "@yomawari/shared/activity";
import { z } from "zod";

const count = z.int().nonnegative();
// The web has the same schema in activity-api.client.ts; keep the two in step.
const activityFileSchema: z.ZodType<ActivityFile> = z.object({
  formatVersion: z.literal(ACTIVITY_FORMAT_VERSION),
  systemActivities: z.array(
    z.object({
      systemId: z.int().positive(),
      shipJumps: count,
      shipKills: count,
      podKills: count,
      npcKills: count,
    }),
  ),
});

/** Throws a ZodError for a file of another shape or format version. */
export function parseActivityFile(json: unknown): ActivityFile {
  return activityFileSchema.parse(json);
}
