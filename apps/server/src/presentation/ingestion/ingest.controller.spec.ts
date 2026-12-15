import { describe, expect, it, vi } from "vitest";
import { INGEST_EVENTS_MAX, INGEST_TEXT_MAX_LENGTH } from "@yomawari/shared/ingest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { IngestEventsUseCase } from "../../application/ingestion/ingest-events.usecase";
import { IngestController } from "./ingest.controller";

const PILOT = toCharacterId(90000001);
// Made up.
const event = {
  kind: "chat",
  channel: " Sample Intel ",
  timestamp: "2026-01-02T03:04:05Z",
  speaker: "Scout One",
  text: "AB-123 clr",
  characterId: 90000001,
};

function setup() {
  const execute = vi.fn<IngestEventsUseCase["execute"]>((_, lines) =>
    Promise.resolve({ accepted: lines.length, duplicates: 0, ignored: 0 }),
  );
  const controller = new IngestController(
    {
      authenticate: ({ sessionSecret }) =>
        Promise.resolve(sessionSecret === "good" ? { characterId: PILOT } : null),
    },
    { execute } as unknown as IngestEventsUseCase,
  );
  return { controller, execute };
}

describe("IngestController", () => {
  it("answers unauthorized without a sender, and clears a stale cookie", async () => {
    const { controller, execute } = setup();

    const none = await controller.post({ session: undefined }, { events: [event] });
    const stale = await controller.post({ session: "old" }, { events: [event] });

    expect(none).toMatchObject({ body: { error: { code: "unauthorized" } }, clearSession: false });
    expect(stale.clearSession).toBe(true);
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses before the body only without a sender", async () => {
    const { controller } = setup();

    expect(await controller.refuse({ session: "good" })).toBeNull();
    expect(await controller.refuse({ session: "old" })).toMatchObject({
      body: { error: { code: "unauthorized" } },
      clearSession: true,
    });
  });

  it("passes the sender's lines on", async () => {
    const { controller, execute } = setup();

    const reply = await controller.post({ session: "good" }, { events: [event] });

    expect(reply.body).toEqual({ accepted: 1, duplicates: 0, ignored: 0 });
    expect(execute).toHaveBeenCalledWith(PILOT, [
      {
        kind: "chat",
        channel: "Sample Intel",
        time: new Date("2026-01-02T03:04:05Z"),
        speaker: "Scout One",
        text: "AB-123 clr",
        characterId: PILOT,
      },
    ]);
  });

  it("ignores a line that is too long, keeping the others", async () => {
    const { controller } = setup();
    const long = { ...event, text: "x".repeat(INGEST_TEXT_MAX_LENGTH + 1) };

    const reply = await controller.post({ session: "good" }, { events: [event, long] });

    expect(reply.body).toEqual({ accepted: 1, duplicates: 0, ignored: 1 });
  });

  it("refuses a body that is not a list of log lines, or a too long one", async () => {
    const { controller, execute } = setup();

    for (const body of [
      undefined,
      [event],
      { events: "no" },
      { events: Array.from({ length: INGEST_EVENTS_MAX + 1 }, () => event) },
      { events: [null] },
      { events: [{ ...event, kind: "other" }] },
      { events: [{ ...event, text: 1 }] },
      { events: [{ ...event, timestamp: "2026-01-02 03:04:05" }] },
      { events: [{ ...event, timestamp: "2026-13-02T03:04:05Z" }] },
      { events: [{ ...event, characterId: 0 }] },
    ]) {
      const reply = await controller.post({ session: "good" }, body);
      expect(reply.body).toMatchObject({ error: { code: "badRequest" } });
    }
    expect(execute).not.toHaveBeenCalled();
  });
});
