import {
  applyReport,
  prepareReport,
} from "@yomawari/shared/domain/intel/intel-application.service";
import type { KeptReport } from "@yomawari/shared/domain/intel/intel-board.service";
import { IntelInterpreter } from "@yomawari/shared/domain/intel/intel-interpreter.service";
import type {
  IntelMessage,
  PlacedReport,
  ReportedPilot,
} from "@yomawari/shared/domain/intel/intel-report.value";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";

export type LocalIntelMessage = IntelMessage & { readonly channel: string };

function normalizeLine(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

/** In-memory board for one browser session. No messages are sent by this reader. */
export class LocalIntelBoard {
  private readonly owners = new Map<
    OwnerId,
    { kept: KeptReport[]; speakers: Map<string, PlacedReport> }
  >();

  private readonly turns = new Map<OwnerId, Promise<void>>();

  constructor(
    private readonly interpreter: IntelInterpreter,
    private readonly resolve: (
      names: readonly string[],
    ) => Promise<ReadonlyMap<string, ReportedPilot>>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  reports(owner: OwnerId): readonly KeptReport[] {
    return this.owners.get(owner)?.kept.slice() ?? [];
  }

  read(owner: OwnerId, messages: readonly LocalIntelMessage[]): Promise<void> {
    const previous = this.turns.get(owner) ?? Promise.resolve();
    const turn = previous.catch(() => undefined).then(() => this.readTurn(owner, messages));
    this.turns.set(owner, turn);
    void turn
      .finally(() => {
        if (this.turns.get(owner) === turn) this.turns.delete(owner);
      })
      .catch(() => undefined);
    return turn;
  }

  private async readTurn(owner: OwnerId, messages: readonly LocalIntelMessage[]): Promise<void> {
    // Require local evidence before sending any name candidate to the resolver.
    const noNames = new Set<string>();
    const candidates = messages.flatMap((message) => {
      const line = this.interpreter.interpret(message, noNames);
      if (line.kind !== "report") return [];
      const { systemId, gateSystemId, shipTypeIds, count } = line.report;
      if (systemId === null && gateSystemId === null && shipTypeIds.length === 0 && count === null)
        return [];
      const whole = normalizeLine(message.text);
      return this.interpreter
        .nameCandidates(message)
        .filter((name) => normalizeLine(name) !== whole);
    });
    const characters: ReadonlyMap<string, ReportedPilot> =
      candidates.length === 0 ? new Map() : await this.resolve(candidates);
    let state = this.owners.get(owner);
    if (state === undefined) {
      state = { kept: [], speakers: new Map() };
      this.owners.set(owner, state);
    }
    for (const message of messages) {
      const line = this.interpreter.interpret(message, new Set(characters.keys()));
      if (line.kind !== "report") continue;
      const key = JSON.stringify([message.channel.toLowerCase(), message.speaker]);
      const prepared = prepareReport(
        line.report,
        state.speakers.get(key) ?? null,
        state.kept,
        characters,
      );
      if (prepared === null) continue;
      state.kept = applyReport(state.kept, prepared, this.now());
      if (prepared.updateSpeaker) state.speakers.set(key, prepared.report);
    }
  }
}
