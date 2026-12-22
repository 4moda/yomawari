interface QueueRecord {
  messageId: string;
  eventSource: string;
  eventSourceARN: string;
  body: string;
}
export interface FanoutConnection {
  id: string;
  hash: string;
  binding: string;
  expiresAt: number;
}
export interface FanoutDelivery {
  decode(body: string): Uint8Array | null;
  pages(): AsyncIterable<readonly FanoutConnection[]>;
  eligible(connection: FanoutConnection): Promise<boolean>;
  post(connectionId: string, body: Uint8Array): Promise<"sent" | "gone">;
  /** Ends the socket, so that the browser reconnects with its current session. */
  close(connectionId: string): Promise<void>;
  prune(connection: FanoutConnection): Promise<void>;
}

/** Matches the AWS SDK default of 50 sockets per client; more would only queue inside the SDK. */
const PARALLEL_CONNECTIONS = 50;

export function createFanoutHandler(queueArn: string, delivery: FanoutDelivery, now = Date.now) {
  return async ({ Records }: { Records: readonly QueueRecord[] }) => {
    const batchItemFailures: { itemIdentifier: string }[] = [];
    for (const record of Records) {
      try {
        if (record.eventSource !== "aws:sqs" || record.eventSourceARN !== queueArn)
          throw new Error("Unexpected queue");
        const bytes = delivery.decode(record.body);
        if (!bytes) continue;
        let failed = false;
        for await (const page of delivery.pages()) {
          for (let offset = 0; offset < page.length; offset += PARALLEL_CONNECTIONS) {
            const outcomes = await Promise.allSettled(
              page.slice(offset, offset + PARALLEL_CONNECTIONS).map(async (connection) => {
                if (
                  connection.expiresAt > now() &&
                  (await delivery.eligible(connection)) &&
                  connection.expiresAt > now()
                ) {
                  if ((await delivery.post(connection.id, bytes)) === "sent") return;
                } else {
                  await delivery.close(connection.id);
                }
                await delivery.prune(connection);
              }),
            );
            if (outcomes.some((x) => x.status === "rejected")) failed = true;
          }
        }
        if (failed) throw new Error("Incomplete delivery");
      } catch {
        // SQS retries this record only. Clients deduplicate copies by killmail ID.
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };
}
