interface QueueRecord {
  messageId: string;
  eventSource: string;
  eventSourceARN: string;
  body: string;
  messageAttributes?: Record<string, { stringValue?: string }>;
}
export interface FanoutConnection {
  id: string;
  hash: string;
  binding: string;
  expiresAt: number;
}
/** First and last connection ID, both inclusive. */
export interface FanoutRange {
  from: string;
  to: string;
}
export interface FanoutDelivery {
  decode(body: string): Uint8Array | null;
  /** Lists the live connections, 100 to a page and without empty pages. */
  pages(range?: FanoutRange): Promise<readonly (readonly FanoutConnection[])[]>;
  /** Queues the same notification again, for one range of connections only. */
  enqueue(body: Uint8Array, range: FanoutRange): Promise<void>;
  /** Reads the sessions of one page together. The result tells which connections may still receive. */
  eligible(page: readonly FanoutConnection[]): Promise<(connection: FanoutConnection) => boolean>;
  post(connectionId: string, body: Uint8Array): Promise<"sent" | "gone">;
  /** Ends the socket, so that the browser reconnects with its current session. */
  close(connectionId: string): Promise<void>;
  prune(connection: FanoutConnection): Promise<void>;
}

/** Matches the AWS SDK default of 50 sockets per client; more would only queue inside the SDK. */
const PARALLEL_CONNECTIONS = 50;

function rangeOf({ messageAttributes }: QueueRecord): FanoutRange | undefined {
  const from = messageAttributes?.["from"]?.stringValue;
  const to = messageAttributes?.["to"]?.stringValue;
  if (!from && !to) return undefined;
  if (!from || !to) throw new Error("Incomplete range");
  return { from, to };
}

export function createFanoutHandler(queueArn: string, delivery: FanoutDelivery, now = Date.now) {
  async function deliver(
    connection: FanoutConnection,
    eligible: (connection: FanoutConnection) => boolean,
    bytes: Uint8Array,
  ) {
    if (connection.expiresAt > now() && eligible(connection)) {
      if ((await delivery.post(connection.id, bytes)) === "sent") return;
    } else {
      await delivery.close(connection.id);
    }
    await delivery.prune(connection);
  }

  /** Returns the errors of single connections, after trying all of them. */
  async function process(record: QueueRecord): Promise<unknown[]> {
    if (record.eventSource !== "aws:sqs" || record.eventSourceARN !== queueArn)
      throw new Error("Unexpected queue");
    const bytes = delivery.decode(record.body);
    if (!bytes) return [];
    const range = rangeOf(record);
    const pages = await delivery.pages(range);
    // More than one page is split over several Lambdas, and each retries only its own range.
    // A message that has a range is never split again, so messages cannot multiply.
    if (!range && pages.length > 1) {
      await Promise.all(
        pages.map(async (page) => {
          const from = page[0]?.id;
          const to = page.at(-1)?.id;
          if (from && to) await delivery.enqueue(bytes, { from, to });
        }),
      );
      return [];
    }
    const errors: unknown[] = [];
    for (const page of pages) {
      const eligible = await delivery.eligible(page);
      for (let offset = 0; offset < page.length; offset += PARALLEL_CONNECTIONS) {
        const outcomes = await Promise.allSettled(
          page
            .slice(offset, offset + PARALLEL_CONNECTIONS)
            .map((connection) => deliver(connection, eligible, bytes)),
        );
        for (const x of outcomes) if (x.status === "rejected") errors.push(x.reason);
      }
    }
    return errors;
  }

  return async ({ Records }: { Records: readonly QueueRecord[] }) => {
    const batchItemFailures: { itemIdentifier: string }[] = [];
    for (const record of Records) {
      const errors = await process(record).catch((error: unknown) => [error]);
      if (errors.length === 0) continue;
      // Names only: the messages may hold connection IDs or parts of the body.
      const names = new Set(errors.map((x) => (x instanceof Error ? x.name : "Unknown")));
      console.warn(`Fanout failed: ${[...names].join(", ")}`);
      // SQS retries this record only. Clients deduplicate copies by killmail ID.
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
    return { batchItemFailures };
  };
}
