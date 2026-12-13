import { describe, expectTypeOf, it } from "vitest";
import type { OwnerId } from "../../shared-kernel/owner-id.value";
import type { LogLine } from "../../domain/ingestion/log-line.value";
import type { SeenLineRepository } from "./seen-line-repository.port";

describe("SeenLineRepository", () => {
  it("adds a line and says whether it was new", () => {
    expectTypeOf<SeenLineRepository["addIfNew"]>().toEqualTypeOf<
      (ownerId: OwnerId, line: LogLine) => Promise<boolean>
    >();
  });
});
