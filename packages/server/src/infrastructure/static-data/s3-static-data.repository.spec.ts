import { GetObjectCommand, PutObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readPublished,
  S3StaticDataRepository,
  type StaticDataS3Client,
} from "./s3-static-data.repository";

const object = {
  Bucket: "eve-common-web",
  ExpectedBucketOwner: "123456789012",
  Key: "yomawari/dev/data/ships.json",
};

function repository(answer: () => Promise<unknown>, timeoutMs?: number) {
  const send = vi.fn(answer);
  const client = { send } as unknown as StaticDataS3Client;
  return { send, store: new S3StaticDataRepository("dev", "123456789012", client, timeoutMs) };
}
const bodyOf = (stream: ReadableStream) => ({ Body: { transformToWebStream: () => stream } });
const failure = (httpStatusCode: number) =>
  new S3ServiceException({
    name: "Synthetic",
    $fault: "client",
    message: "synthetic",
    $metadata: { httpStatusCode },
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("S3StaticDataRepository", () => {
  it("reads the text of the exact Phase object", async () => {
    const { store, send } = repository(() => Promise.resolve(bodyOf(new Blob(["船"]).stream())));
    expect(await store.current("ships.json")).toBe("船");
    const [command] = send.mock.calls[0] as unknown as [GetObjectCommand];
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect(command.input).toEqual(object);
  });

  it("writes with the headers of the deployment", async () => {
    const { store, send } = repository(() => Promise.resolve({}));
    await store.write("ships.json", "{}");
    const [command] = send.mock.calls[0] as unknown as [PutObjectCommand];
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input).toEqual({
      ...object,
      Body: "{}",
      ContentType: "application/json",
      CacheControl: "max-age=300",
    });
  });

  it.each([403, 404])("takes %i for a missing file", async (status) => {
    const { store } = repository(() => Promise.reject(failure(status)));
    expect(await store.current("ships.json")).toBeNull();
  });

  it.each([failure(500), new DOMException("late", "TimeoutError")])(
    "rejects on any other failure",
    async (error) => {
      const { store } = repository(() => Promise.reject(error));
      await expect(store.current("ships.json")).rejects.toBe(error);
    },
  );

  it("stops a body that does not finish in time", async () => {
    const { store } = repository(() => Promise.resolve(bodyOf(new ReadableStream())), 10);
    await expect(store.current("ships.json")).rejects.toThrow("timeout");
  });
});

describe("readPublished", () => {
  it("parses the published file", async () => {
    const store = { read: () => Promise.resolve("[1]") };
    expect(
      await readPublished<unknown>(
        store,
        "ships.json",
        (json) => json,
        () => 0,
      ),
    ).toEqual([1]);
  });

  it.each([
    ["AccessDenied", () => Promise.reject(Object.assign(new Error("x"), { name: "AccessDenied" }))],
    ["SyntaxError", () => Promise.resolve("<html>")],
    ["RangeError", () => Promise.resolve("{}")],
  ])("falls back with one warning on %s", async (reason, read) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const parse = () => {
      throw new RangeError("bad shape");
    };
    expect(await readPublished({ read }, "ships.json", parse, () => "packaged")).toBe("packaged");
    expect(warn.mock.calls).toEqual([
      [`Published data not used (event=static_data_fallback, file=ships.json, reason=${reason})`],
    ]);
  });
});
