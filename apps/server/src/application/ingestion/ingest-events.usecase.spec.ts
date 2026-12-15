import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { LogLine } from "@yomawari/domain/ingestion/log-line.value";
import { IngestEventsUseCase } from "./ingest-events.usecase";
import type { IntelMessageSink } from "./intel-message-sink.port";

const PILOT = toCharacterId(90000001);
const now = new Date("2026-01-02T03:00:00Z");

// Every line and name here is made up.
const line = (text: string, secondsAgo: number, part: Partial<LogLine> = {}): LogLine => ({
  kind: "chat",
  channel: "Sample Intel",
  time: new Date(now.getTime() - secondsAgo * 1000),
  speaker: "Scout One",
  text,
  characterId: PILOT,
  ...part,
});

function setup() {
  const seen = new Set<string>();
  const sink = { receive: vi.fn<IntelMessageSink["receive"]>(() => Promise.resolve()) };
  const useCase = new IngestEventsUseCase(
    { channelsOf: () => Promise.resolve(["Sample Intel"]) },
    {
      addIfNew: (_, { text }) => {
        const isNew = !seen.has(text);
        seen.add(text);
        return Promise.resolve(isNew);
      },
    },
    sink,
    () => now,
  );
  return { useCase, sink };
}

describe("IngestEventsUseCase", () => {
  it("passes on the new intel lines, oldest first, and counts the rest", async () => {
    const { useCase, sink } = setup();

    const result = await useCase.execute(PILOT, [
      line("second", 10),
      line("first", 20),
      line("first", 20),
      line("elsewhere", 10, { channel: "Corp" }),
      line("stale", 3600),
    ]);

    expect(result).toEqual({ accepted: 2, duplicates: 1, ignored: 2 });
    expect(sink.receive).toHaveBeenCalledExactlyOnceWith("character:90000001", [
      expect.objectContaining({ text: "first" }),
      expect.objectContaining({ text: "second" }),
    ]);
  });

  it("calls the sink only when there is something new", async () => {
    const { useCase, sink } = setup();
    await useCase.execute(PILOT, [line("first", 20)]);
    sink.receive.mockClear();

    const again = await useCase.execute(PILOT, [line("first", 20)]);

    expect(again).toEqual({ accepted: 0, duplicates: 1, ignored: 0 });
    expect(sink.receive).not.toHaveBeenCalled();
  });
});
