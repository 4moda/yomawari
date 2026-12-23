import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import type { JumpGraphSource } from "../../application/cartography/star-map.port";

/** Reads the star map on the first use and keeps it. Calls at the same time share one read. */
export class LazyJumpGraphLoader implements JumpGraphSource {
  private loading: Promise<JumpGraph> | undefined;

  constructor(private readonly read: () => Promise<JumpGraph>) {}

  load(): Promise<JumpGraph> {
    this.loading ??= this.read().catch((error: unknown) => {
      this.loading = undefined; // The next call tries again.
      throw error;
    });
    return this.loading;
  }
}
