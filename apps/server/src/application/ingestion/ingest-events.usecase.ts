import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { IntelMessageReceived } from "@yomawari/domain/ingestion/intel-message-received.event";
import { routeLogLine } from "@yomawari/domain/ingestion/log-line-router.service";
import { isCurrentLogLine, type LogLine } from "@yomawari/domain/ingestion/log-line.value";
import { INTEL_CHANNEL_SOURCE_TOKEN, type IntelChannelSource } from "./intel-channel-source.port";
import { INTEL_MESSAGE_SINK_TOKEN, type IntelMessageSink } from "./intel-message-sink.port";
import { SEEN_LINE_REPOSITORY_TOKEN, type SeenLineRepository } from "./seen-line-repository.port";

export interface IngestResult {
  readonly accepted: number;
  readonly duplicates: number;
  readonly ignored: number;
}

/** Takes a sender's log lines: passes on the new ones of the intel channels, oldest first. */
@injectable()
export class IngestEventsUseCase {
  constructor(
    @inject(INTEL_CHANNEL_SOURCE_TOKEN) private readonly channels: IntelChannelSource,
    @inject(SEEN_LINE_REPOSITORY_TOKEN) private readonly seen: SeenLineRepository,
    @inject(INTEL_MESSAGE_SINK_TOKEN) private readonly sink: IntelMessageSink,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(characterId: CharacterId, lines: readonly LogLine[]): Promise<IngestResult> {
    const ownerId = ownerIdForCharacter(characterId);
    const intelChannels = await this.channels.channelsOf(characterId);
    const now = this.now();
    const messages: IntelMessageReceived[] = [];
    let duplicates = 0;
    let ignored = 0;
    // A sender reads one file after another, so the lines of a request are not in order.
    for (const line of [...lines].sort((a, b) => a.time.getTime() - b.time.getTime())) {
      const message = isCurrentLogLine(line, now) ? routeLogLine(line, intelChannels) : null;
      if (message === null) ignored++;
      else if (await this.seen.addIfNew(ownerId, line)) messages.push(message);
      else duplicates++;
    }
    if (messages.length > 0) await this.sink.receive(ownerId, messages);
    return { accepted: messages.length, duplicates, ignored };
  }
}

export const INGEST_EVENTS_USECASE_TOKEN = createToken<IngestEventsUseCase>(
  "ingestion.IngestEventsUseCase",
);
