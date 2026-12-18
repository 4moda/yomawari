import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ESI_ALLIANCES_URL,
  ESI_CORPORATIONS_URL,
  ESI_TICKERS_RETRY_MS,
  EsiTickersClient,
} from "./esi-tickers.client";

function setUp() {
  let nowMs = 0;
  const fetchFn = vi.fn<typeof fetch>((input) =>
    Promise.resolve(
      (input as string).startsWith(ESI_ALLIANCES_URL)
        ? Response.json({ ticker: "ALLY" })
        : new Response("not found", { status: 404 }),
    ),
  );
  const client = new EsiTickersClient(fetchFn, () => new Date(nowMs));
  return {
    client,
    fetchFn,
    pass: (ms: number) => {
      nowMs += ms;
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EsiTickersClient", () => {
  it("answers at once with what it knows, and asks for each id once", async () => {
    const { client, fetchFn } = setUp();

    expect(client.knownTickers([98000001], [99000001, 99000001])).toEqual(new Map());

    await vi.waitFor(() => {
      expect(client.knownTickers([98000001], [99000001])).toEqual(new Map([[99000001, "ALLY"]]));
    });
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      `${ESI_CORPORATIONS_URL}98000001/`,
      `${ESI_ALLIANCES_URL}99000001/`,
    ]);
  });

  it("can wait for the tickers not known yet", async () => {
    const { client } = setUp();

    await expect(client.loadTickers([98000001], [99000001])).resolves.toEqual(
      new Map([[99000001, "ALLY"]]),
    );
  });

  it("cuts only the caller's wait short and keeps an already known ticker", async () => {
    const controller = new AbortController();
    let answerCorporation: (response: Response) => void = () => undefined;
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerCorporation = resolve;
          }),
      )
      .mockResolvedValueOnce(Response.json({ ticker: "ALLY" }));
    const client = new EsiTickersClient(fetchFn);
    const partial = client.loadTickers([98000001], [99000001], controller.signal);
    try {
      await vi.waitFor(() => {
        expect(client.knownTickers([], [99000001])).toEqual(new Map([[99000001, "ALLY"]]));
      });
    } finally {
      controller.abort();
    }

    expect(await partial).toEqual(new Map([[99000001, "ALLY"]]));
    expect(fetchFn.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
    answerCorporation(Response.json({ ticker: "CORP" }));
    await expect(client.loadTickers([98000001], [99000001])).resolves.toEqual(
      new Map([
        [98000001, "CORP"],
        [99000001, "ALLY"],
      ]),
    );
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("leaves ESI alone for a minute after a failure", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { client, fetchFn, pass } = setUp();
    fetchFn.mockRejectedValueOnce(new Error("no network"));

    client.knownTickers([], [99000001]);
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledTimes(1);
    });
    client.knownTickers([], [99000001]);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    pass(ESI_TICKERS_RETRY_MS);
    client.knownTickers([], [99000001]);
    await vi.waitFor(() => {
      expect(client.knownTickers([], [99000001])).toEqual(new Map([[99000001, "ALLY"]]));
    });
  });
});
