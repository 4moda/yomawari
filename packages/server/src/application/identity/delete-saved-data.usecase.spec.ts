import { describe, expect, it } from "vitest";
import {
  createSessionMetadata,
  toSessionId,
} from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { DeleteSavedDataUseCase } from "./delete-saved-data.usecase";

const own = createSessionMetadata({
  id: toSessionId("own"),
  characterId: toCharacterId(90000001),
  characterName: "Test Pilot",
  scopes: [],
  createdAt: new Date("2026-12-07T12:00:00Z"),
  expiresAt: new Date("2027-01-06T12:00:00Z"),
});

/** Records every step; the one named in `failing` rejects once. */
function setup() {
  const steps: string[] = [];
  const failing = { step: "" };
  const did = (step: string) => {
    steps.push(step);
    if (step !== failing.step) return Promise.resolve();
    failing.step = "";
    return Promise.reject(new Error("store down"));
  };
  const use = new DeleteSavedDataUseCase(
    {
      current: (secret) => Promise.resolve(secret === "secret" ? own : null),
      logOutById: (id) => did(`session ${id}`),
    },
    {
      idsOf: () => Promise.resolve([toSessionId("own"), toSessionId("other")]),
      forgetIds: (id) => did(`ids ${String(id)}`),
    },
    [{ delete: (id) => did(`settings ${id}`) }, { delete: (id) => did(`terms ${id}`) }],
  );
  return { use, steps, failing };
}

const ALL = [
  "session other",
  "settings character:90000001",
  "terms character:90000001",
  "ids 90000001",
  "session own",
];

describe("DeleteSavedDataUseCase", () => {
  it("deletes everything, the caller's own session last", async () => {
    const { use, steps } = setup();
    expect(await use.execute("secret")).toBe(true);
    expect(steps).toEqual(ALL);
  });

  it("deletes everything of a character without keeping a session, and can run again", async () => {
    const { use, steps, failing } = setup();
    const all = ["session own", ...ALL.slice(0, -1)];
    failing.step = "terms character:90000001";
    await expect(use.deleteAllOf(own.characterId)).rejects.toThrow("store down");
    steps.length = 0;
    await use.deleteAllOf(own.characterId);
    expect(steps).toEqual(all);
  });

  it("deletes nothing without an active session", async () => {
    const { use, steps } = setup();
    expect(await use.execute(null)).toBe(false);
    expect(await use.execute("unknown")).toBe(false);
    expect(steps).toEqual([]);
  });

  it.each(ALL)(
    "rejects when '%s' fails, keeps the own session until then, and can run again",
    async (step) => {
      const { use, steps, failing } = setup();
      failing.step = step;
      await expect(use.execute("secret")).rejects.toThrow("store down");
      if (step !== "session own") expect(steps).not.toContain("session own");

      steps.length = 0;
      expect(await use.execute("secret")).toBe(true);
      expect(steps).toEqual(ALL);
    },
  );
});
