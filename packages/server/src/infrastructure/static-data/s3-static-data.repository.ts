import { log } from "../../observability/diagnostic-logger";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3ServiceException,
  type GetObjectCommandOutput,
  type PutObjectCommandOutput,
} from "@aws-sdk/client-s3";
import type {
  StaticDataName,
  StaticDataStore,
} from "../../application/static-data/static-data-store.port";

type Request = { abortSignal: AbortSignal };

export interface StaticDataS3Client {
  send(
    command: GetObjectCommand,
    options: Request,
  ): Promise<
    Pick<GetObjectCommandOutput, "$metadata"> & {
      Body?: { transformToWebStream(): ReadableStream };
    }
  >;
  send(command: PutObjectCommand, options: Request): Promise<PutObjectCommandOutput>;
}

/** The Web origin's /data/ files, served to browsers by CloudFront. */
export class S3StaticDataRepository implements StaticDataStore {
  constructor(
    private readonly phase: "dev" | "prd",
    private readonly accountId: string,
    private readonly client: StaticDataS3Client,
    /** For one whole request, its body included. */
    private readonly timeoutMs = 2_000,
  ) {}

  async read(name: StaticDataName): Promise<string> {
    const abortSignal = AbortSignal.timeout(this.timeoutMs);
    const { Body } = await this.client.send(new GetObjectCommand(this.object(name)), {
      abortSignal,
    });
    if (!Body) throw new Error("Missing static data body.");
    // The SDK's signal covers only the wait for the headers.
    const body = Body.transformToWebStream().pipeThrough(new TransformStream(), {
      signal: abortSignal,
    });
    return new Response(body).text();
  }

  async current(name: StaticDataName): Promise<string | null> {
    try {
      return await this.read(name);
    } catch (error) {
      // Without ListBucket, S3 answers 403 for a missing object.
      const status = error instanceof S3ServiceException && error.$metadata.httpStatusCode;
      if (status === 403 || status === 404) return null;
      throw error;
    }
  }

  async write(name: StaticDataName, text: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        ...this.object(name),
        Body: text,
        // The same as the deployment sets (.github/actions/stage-web-origin/extract.py).
        ContentType: "application/json",
        CacheControl: "max-age=300",
      }),
      { abortSignal: AbortSignal.timeout(this.timeoutMs) },
    );
  }

  private object(name: StaticDataName) {
    return {
      Bucket: "eve-common-web",
      ExpectedBucketOwner: this.accountId,
      Key: `yomawari/${this.phase}/data/${name}`,
    };
  }
}

/** The published file, or `fallback` with one line in the log when it cannot be used. */
export async function readPublished<T>(
  store: Pick<S3StaticDataRepository, "read">,
  name: StaticDataName,
  parse: (json: unknown) => T,
  fallback: () => T | Promise<T>,
): Promise<T> {
  try {
    return parse(JSON.parse(await store.read(name)));
  } catch (error) {
    const reason =
      error instanceof Error &&
      [
        "AccessDenied",
        "NoSuchKey",
        "NotFound",
        "S3ServiceException",
        "SyntaxError",
        "RangeError",
        "ZodError",
        "TimeoutError",
        "AbortError",
      ].includes(error.name)
        ? error.name
        : "unknown";
    log.warn({ event: "static_data_fallback", file: name, reason });
    return fallback();
  }
}
