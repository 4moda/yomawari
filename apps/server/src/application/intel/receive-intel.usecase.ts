import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import { keepReport } from "@yomawari/domain/intel/intel-board.service";
import { continueReport } from "@yomawari/domain/intel/intel-continuation.service";
import type { IntelInterpreter } from "@yomawari/domain/intel/intel-interpreter.service";
import type {
  IntelMessage,
  IntelReport,
  PlacedReport,
  ReportedPilot,
} from "@yomawari/domain/intel/intel-report.value";
import {
  CHARACTER_NAME_SOURCE_TOKEN,
  type CharacterNameSource,
  type NamedCharacter,
} from "./character-name-source.port";
import {
  INTEL_REPORT_REPOSITORY_TOKEN,
  type IntelReportRepository,
} from "./intel-report-repository.port";
import {
  SPEAKER_REPORT_REPOSITORY_TOKEN,
  type SpeakerReportRepository,
} from "./speaker-report-repository.port";

export const INTEL_INTERPRETER_TOKEN = createToken<IntelInterpreter>("intel.IntelInterpreter");

export type ChannelMessage = IntelMessage & { readonly channel: string };

/**
 * Reads new intel lines into reports and keeps them for their owner, joining a speaker's lines
 * that belong together. An owner's
 * lines are read one call at a time, in the order of the calls, so that two senders (two tabs) do
 * not change the reports under each other.
 */
@injectable()
export class ReceiveIntelUseCase {
  /** The call each owner's next one waits for. */
  private readonly turns = new Map<OwnerId, Promise<unknown>>();

  constructor(
    @inject(INTEL_INTERPRETER_TOKEN) private readonly interpreter: IntelInterpreter,
    @inject(SPEAKER_REPORT_REPOSITORY_TOKEN) private readonly latest: SpeakerReportRepository,
    @inject(CHARACTER_NAME_SOURCE_TOKEN) private readonly characters: CharacterNameSource,
    @inject(INTEL_REPORT_REPOSITORY_TOKEN) private readonly reports: IntelReportRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The new and extended reports of the lines, given oldest first. */
  async execute(ownerId: OwnerId, messages: readonly ChannelMessage[]): Promise<PlacedReport[]> {
    // Asked at once, for all the lines together; only the reading waits for the call before.
    // The newest lines first, so that they are asked before the time for asking runs out.
    const names = this.characters.resolveCharacters(
      [...messages].reverse().flatMap((message) => this.interpreter.nameCandidates(message)),
    );
    const before = this.turns.get(ownerId) ?? Promise.resolve();
    const turn = before
      // A call that failed must not stop the ones after it.
      .catch(() => undefined)
      .then(async () => this.read(ownerId, messages, await names));
    this.turns.set(ownerId, turn);
    try {
      return await turn;
    } finally {
      if (this.turns.get(ownerId) === turn) this.turns.delete(ownerId);
    }
  }

  private async read(
    ownerId: OwnerId,
    messages: readonly ChannelMessage[],
    characters: ReadonlyMap<string, NamedCharacter>,
  ): Promise<PlacedReport[]> {
    const read: PlacedReport[] = [];
    let kept = await this.reports.get(ownerId);
    const knownNames = new Set(characters.keys());
    for (const message of messages) {
      const line = this.interpreter.interpret(message, knownNames);
      if (line.kind !== "report") continue;
      const { channel, speaker } = message;
      const previous = await this.latest.get(ownerId, channel, speaker);
      // A line without a system that is not a "clr" adds to the last report, but not to one that
      // is no longer kept: a "clr" removed it, and adding to it would bring it back.
      const adds = line.report.systemId === null && line.report.status !== "clear";
      if (adds && previous !== null && !kept.some((other) => other.report === previous)) continue;
      // The characters are kept with the report, so that reading it asks nothing again.
      const named: IntelReport<ReportedPilot> = {
        ...line.report,
        pilots: line.report.pilots.flatMap((name) => characters.get(name.toLowerCase()) ?? []),
      };
      const report = continueReport(previous, named);
      if (report === null) continue;
      read.push(report);
      kept = keepReport(kept, report, adds ? previous : null, this.now());
      // A line that arrives late does not replace a newer report.
      if (previous === null || report.time >= previous.time) {
        await this.latest.put(ownerId, channel, speaker, report);
      }
    }
    await this.reports.put(ownerId, kept);
    return read;
  }
}

export const RECEIVE_INTEL_USECASE_TOKEN = createToken<ReceiveIntelUseCase>(
  "intel.ReceiveIntelUseCase",
);
