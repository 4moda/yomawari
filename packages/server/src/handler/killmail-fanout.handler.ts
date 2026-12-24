import { log } from "../utils/logger";
interface QueueRecord {
  messageId: string;
  eventSource: string;
  eventSourceARN: string;
  body: string;
  attributes?: { ApproximateReceiveCount?: string };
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
  /** The ID that the Feed gave the notification; retries and split messages keep it. */
  decode(body: string): { id: string; bytes: Uint8Array } | null;
  /** Lists the live connections, 100 to a page and without empty pages. */
  pages(range?: FanoutRange): Promise<readonly (readonly FanoutConnection[])[]>;
  /** Queues the same notification again, for one range of connections only. */
  enqueue(body: Uint8Array, range: FanoutRange): Promise<void>;
  eligible(connection: FanoutConnection): Promise<boolean>;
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

interface DeliveryCounts {
  notificationId?: string;
  ignored: number;
  noTargets: number;
  splitAttempted: number;
  splitConfirmed: number;
  sent: number;
  gone: number;
  ineligible: number;
  pruned: number;
  failures: Record<string, number>;
}

/** Only allow fixed operation names and numeric HTTP status; never emit SDK messages or IDs. */
function countFailure(counts: DeliveryCounts, stage: string, error: unknown): void {
  const metadata =
    typeof error === "object" && error !== null && "$metadata" in error ? error.$metadata : null;
  const status =
    typeof metadata === "object" && metadata !== null && "httpStatusCode" in metadata
      ? metadata.httpStatusCode
      : null;
  const key =
    typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 600
      ? `${stage}:${String(status)}`
      : stage;
  counts.failures[key] = (counts.failures[key] ?? 0) + 1;
}

export function createFanoutHandler(queueArn: string, delivery: FanoutDelivery, now = Date.now) {
  async function deliver(connection: FanoutConnection, bytes: Uint8Array, counts: DeliveryCounts) {
    let stage = "eligible";
    try {
      if (
        connection.expiresAt > now() &&
        (await delivery.eligible(connection)) &&
        connection.expiresAt > now()
      ) {
        stage = "post";
        if ((await delivery.post(connection.id, bytes)) === "sent") {
          counts.sent++;
          return;
        }
        counts.gone++;
      } else {
        counts.ineligible++;
        stage = "close";
        await delivery.close(connection.id);
      }
      stage = "prune";
      await delivery.prune(connection);
      counts.pruned++;
    } catch (error) {
      countFailure(counts, stage, error);
      throw error;
    }
  }

  /** Returns whether the record failed, after trying all of its connections. */
  async function process(record: QueueRecord, counts: DeliveryCounts): Promise<boolean> {
    let stage = "decode";
    try {
      if (record.eventSource !== "aws:sqs" || record.eventSourceARN !== queueArn)
        throw new Error("Unexpected queue");
      const notification = delivery.decode(record.body);
      if (!notification) {
        counts.ignored++;
        return false;
      }
      const { id, bytes } = notification;
      counts.notificationId = id;
      const range = rangeOf(record);
      stage = "list";
      const pages = await delivery.pages(range);
      if (pages.length === 0) counts.noTargets++;
      // More than one page is split over several Lambdas, and each retries only its own range.
      // A message that has a range is never split again, so messages cannot multiply.
      if (!range && pages.length > 1) {
        stage = "enqueue";
        // Keep the original early rejection. Record only enqueues confirmed before the
        // response: the rest may have succeeded at the service despite a failed record.
        await Promise.all(
          pages.map(async (page) => {
            const from = page[0]?.id;
            const to = page.at(-1)?.id;
            if (!from || !to) return;
            counts.splitAttempted++;
            await delivery.enqueue(bytes, { from, to });
            counts.splitConfirmed++;
          }),
        );
        return false;
      }
      let failed = false;
      for (const page of pages) {
        for (let offset = 0; offset < page.length; offset += PARALLEL_CONNECTIONS) {
          const outcomes = await Promise.allSettled(
            page
              .slice(offset, offset + PARALLEL_CONNECTIONS)
              .map((connection) => deliver(connection, bytes, counts)),
          );
          if (outcomes.some((x) => x.status === "rejected")) failed = true;
        }
      }
      return failed;
    } catch (error) {
      countFailure(counts, stage, error);
      return true;
    }
  }

  return async ({ Records }: { Records: readonly QueueRecord[] }) => {
    const batchItemFailures: { itemIdentifier: string }[] = [];
    for (const record of Records) {
      const counts: DeliveryCounts = {
        ignored: 0,
        noTargets: 0,
        splitAttempted: 0,
        splitConfirmed: 0,
        sent: 0,
        gone: 0,
        ineligible: 0,
        pruned: 0,
        failures: {},
      };
      const failed = await process(record, counts);
      const summary = {
        event: "fanout",
        messageId: record.messageId,
        receiveCount: Number(record.attributes?.ApproximateReceiveCount ?? 1),
        ...counts,
      };
      if (failed) {
        // SQS retries this record only. Clients deduplicate copies by killmail ID.
        batchItemFailures.push({ itemIdentifier: record.messageId });
        log.error(summary);
      } else log.info(summary);
    }
    return { batchItemFailures };
  };
}
