import { createToken } from "../../di/token";
import type { OwnerId } from "../../shared-kernel/owner-id.value";
import type { IntelMessageReceived } from "../../domain/ingestion/intel-message-received.event";

/** Where new intel lines go, oldest first. */
export interface IntelMessageSink {
  receive(ownerId: OwnerId, messages: readonly IntelMessageReceived[]): Promise<void>;
}

export const INTEL_MESSAGE_SINK_TOKEN = createToken<IntelMessageSink>("ingestion.IntelMessageSink");
