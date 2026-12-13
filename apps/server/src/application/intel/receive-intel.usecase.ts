import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { OwnerId } from "../../shared-kernel/owner-id.value";
import { continueReport } from "../../domain/intel/intel-continuation.service";
import type { IntelInterpreter } from "../../domain/intel/intel-interpreter.service";
import type { IntelMessage, IntelReport } from "../../domain/intel/intel-report.value";
import {
  SPEAKER_REPORT_REPOSITORY_TOKEN,
  type SpeakerReportRepository,
} from "./speaker-report-repository.port";

export const INTEL_INTERPRETER_TOKEN = createToken<IntelInterpreter>("intel.IntelInterpreter");

export type ChannelMessage = IntelMessage & { readonly channel: string };

/** Reads new intel lines into reports, joining a speaker's lines that belong together. */
@injectable()
export class ReceiveIntelUseCase {
  constructor(
    @inject(INTEL_INTERPRETER_TOKEN) private readonly interpreter: IntelInterpreter,
    @inject(SPEAKER_REPORT_REPOSITORY_TOKEN) private readonly latest: SpeakerReportRepository,
  ) {}

  /**
   * The new and extended reports of the lines, given oldest first. Pilot names are not looked up
   * yet (step 17c), so the reports carry none.
   */
  async execute(ownerId: OwnerId, messages: readonly ChannelMessage[]): Promise<IntelReport[]> {
    const reports: IntelReport[] = [];
    for (const message of messages) {
      const line = this.interpreter.interpret(message, new Set());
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
