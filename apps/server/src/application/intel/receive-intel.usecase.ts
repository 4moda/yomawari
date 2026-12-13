import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { OwnerId } from "../../shared-kernel/owner-id.value";
import { continueReport } from "../../domain/intel/intel-continuation.service";
import type { IntelInterpreter } from "../../domain/intel/intel-interpreter.service";
import type { IntelMessage, IntelReport } from "../../domain/intel/intel-report.value";
import {
  CHARACTER_NAME_SOURCE_TOKEN,
  type CharacterNameSource,
} from "./character-name-source.port";
import {
  SPEAKER_REPORT_REPOSITORY_TOKEN,
  type SpeakerReportRepository,
} from "./speaker-report-repository.port";

export const INTEL_INTERPRETER_TOKEN = createToken<IntelInterpreter>("intel.IntelInterpreter");

export type ChannelMessage = IntelMessage & { readonly channel: string };

/**
 * Reads new intel lines into reports, joining a speaker's lines that belong together. An owner's
 * lines are read one call at a time, in the order of the calls, so that two senders (two tabs) do
 * not change a speaker's last report under each other.
 */
@injectable()
export class ReceiveIntelUseCase {
  /** The call each owner's next one waits for. */
  private readonly turns = new Map<OwnerId, Promise<unknown>>();

  constructor(
    @inject(INTEL_INTERPRETER_TOKEN) private readonly interpreter: IntelInterpreter,
    @inject(SPEAKER_REPORT_REPOSITORY_TOKEN) private readonly latest: SpeakerReportRepository,
    @inject(CHARACTER_NAME_SOURCE_TOKEN) private readonly characters: CharacterNameSource,
  ) {}

  /** The new and extended reports of the lines, given oldest first. */
  async execute(ownerId: OwnerId, messages: readonly ChannelMessage[]): Promise<IntelReport[]> {
    // Asked at once, for all the lines together; only the reading waits for the call before.
    // The newest lines first, so that they are asked before the time for asking runs out.
    const names = this.characters.resolveCharacters(
      [...messages].reverse().flatMap((message) => this.interpreter.nameCandidates(message)),
    );
    const before = this.turns.get(ownerId) ?? Promise.resolve();
    const turn = before
      // A call that failed must not stop the ones after it.
      .catch(() => undefined)
      .then(async () => this.read(ownerId, messages, new Set((await names).keys())));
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
    knownNames: ReadonlySet<string>,
  ): Promise<IntelReport[]> {
    const reports: IntelReport[] = [];
    for (const message of messages) {
      const line = this.interpreter.interpret(message, knownNames);
      if (line.kind !== "report") continue;
      const { channel, speaker } = message;
      const previous = await this.latest.get(ownerId, channel, speaker);
      const report = continueReport(previous, line.report);
      if (report === null) continue;
      reports.push(report);
      // A line that arrives late does not replace a newer report.
      if (previous === null || report.time >= previous.time) {
        await this.latest.put(ownerId, channel, speaker, report);
      }
    }
    return reports;
  }
}

export const RECEIVE_INTEL_USECASE_TOKEN = createToken<ReceiveIntelUseCase>(
  "intel.ReceiveIntelUseCase",
);
