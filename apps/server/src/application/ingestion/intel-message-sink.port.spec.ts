import { describe, expectTypeOf, it } from "vitest";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { IntelMessageReceived } from "@yomawari/domain/ingestion/intel-message-received.event";
import type { IntelMessageSink } from "./intel-message-sink.port";

describe("IntelMessageSink", () => {
  it("receives an owner's messages", () => {
    expectTypeOf<IntelMessageSink["receive"]>().toEqualTypeOf<
      (ownerId: OwnerId, messages: readonly IntelMessageReceived[]) => Promise<void>
    >();
  });
});
