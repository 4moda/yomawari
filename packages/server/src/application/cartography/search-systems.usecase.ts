import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import {
  securityBandOf,
  type SecurityBand,
} from "@yomawari/shared/domain/cartography/security-band.value";
import type { SolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import { JUMP_GRAPH_TOKEN } from "./star-map.port";

export interface SearchSystemsInput {
  /**
   * Matched without regard to case, after trimming and collapsing runs of whitespace to one
   * space. Must not be empty once trimmed.
   */
  readonly text: string;
  /** The most systems to return, a whole number from 1. */
  readonly limit: number;
}

export interface SystemMatch {
  readonly id: SystemId;
  readonly name: string;
  readonly securityStatus: number;
  readonly securityBand: SecurityBand;
}

interface IndexedSystem {
  readonly system: SolarSystem;
  readonly lowerName: string;
}

/**
 * Finds systems by name: names that start with the text first, then names that contain it,
 * each group sorted by name (without regard to case, then as written, then by id).
 */
@injectable()
export class SearchSystemsUseCase {
  /** Every system, sorted by name once, so a search only filters. */
  private readonly index: readonly IndexedSystem[];

  constructor(@inject(JUMP_GRAPH_TOKEN) graph: JumpGraph) {
    this.index = graph
      .systems()
      .map((system) => ({ system, lowerName: system.name.toLowerCase() }))
      .sort(byName);
  }

  /** Throws RangeError for an empty text or a limit below 1 (the caller checks first). */
  execute(input: SearchSystemsInput): readonly SystemMatch[] {
    // System names have single spaces ("New Caldari"), so runs of spaces in the text are one.
    const text = input.text.trim().replace(/\s+/g, " ").toLowerCase();
    if (text === "") throw new RangeError("The search text is empty");
    if (!Number.isSafeInteger(input.limit) || input.limit < 1) {
      throw new RangeError(`limit must be a whole number from 1, got ${String(input.limit)}`);
    }

    const starting: SolarSystem[] = [];
    const containing: SolarSystem[] = [];
    for (const { system, lowerName } of this.index) {
      if (lowerName.startsWith(text)) starting.push(system);
      else if (lowerName.includes(text)) containing.push(system);
    }
    return [...starting, ...containing].slice(0, input.limit).map((system) => ({
      id: system.id,
      name: system.name,
      securityStatus: system.securityStatus,
      securityBand: securityBandOf(system),
    }));
  }
}

/** Plain code-unit order, so the result does not depend on the runtime's locale data. */
function compare(a: string | number, b: string | number): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function byName(a: IndexedSystem, b: IndexedSystem): number {
  return (
    compare(a.lowerName, b.lowerName) ||
    compare(a.system.name, b.system.name) ||
    compare(a.system.id, b.system.id)
  );
}

export const SEARCH_SYSTEMS_USECASE_TOKEN = createToken<SearchSystemsUseCase>(
  "cartography.SearchSystemsUseCase",
);
