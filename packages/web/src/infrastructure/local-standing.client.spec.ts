import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalStandingClient, STANDING_MAX_AGE_MS } from "./local-standing.client";

const CREATED_AT = "2026-12-19T12:00:00.000Z";
const LOGIN = {
  createdAt: CREATED_AT,
  characterId: 1,
  key: "test scopes",
  expiresAt: Date.parse(CREATED_AT) + 30 * STANDING_MAX_AGE_MS,
};
const advance = (time = 0) => vi.advanceTimersByTimeAsync(time);
const profile = (corporationId = 2) => Response.json({ corporationId, allianceId: null });

function setup() {
  const state = { status: 200, corporationId: 2 };
  const fetchFn = vi.fn<typeof fetch>((url) => {
    if (url === "/api/v1/characters/1") return Promise.resolve(profile(state.corporationId));
    if (url === "/api/v1/characters/1/contact-lists")
      return Promise.resolve(Response.json({ contactLists: [] }, { status: state.status }));
    return Promise.reject(new Error("Unexpected HTTP request"));
  });
  const standing = new LocalStandingClient(fetchFn);
  standing.setSession(LOGIN.characterId, LOGIN.createdAt);
  return { state, fetchFn, standing };
}

beforeEach(() => vi.useFakeTimers({ now: Date.parse(CREATED_AT) }));
afterEach(() => vi.useRealTimers());

describe("local standing cache", () => {
  it("does not fetch from either reader, retains standing across same-scope reconnect and expires without HTTP", async () => {
    const { fetchFn, standing } = setup();
    expect(standing.current()).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();

    const drop = standing.watchSocket()(LOGIN);
    expect(standing.read(1)).toBeNull();
    expect(standing.current()).toBeNull();
    await advance();
    const cached = standing.read(1);
    expect(cached?.personalized).toBe(true);
    expect(standing.current()).toBe(cached);
    expect(standing.read(2)).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await advance(300_000);
    expect(standing.current()).toBe(cached);
    drop();
    expect(standing.current()).toBeNull();
    const release = standing.watchSocket()({ ...LOGIN });
    expect(standing.current()).toBe(cached);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await advance(STANDING_MAX_AGE_MS - 300_000);
    expect(standing.current()).toBeNull();
    expect(standing.read(1)).toBeNull();
    await advance(300_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    release();
    const close = standing.watchSocket()({ ...LOGIN });
    await advance();
    expect(fetchFn).toHaveBeenCalledTimes(4);
    expect(standing.current()?.personalized).toBe(true);
    close();
  });

  it("does not retry a 401 until a new connection", async () => {
    const { fetchFn, state, standing } = setup();
    state.status = 401;
    const drop = standing.watchSocket()(LOGIN);
    await advance();
    state.status = 200;
    await advance(300_000);
    expect(standing.current()).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    drop();
    const close = standing.watchSocket()({ ...LOGIN });
    await advance();
    expect(standing.current()?.personalized).toBe(true);
    close();
  });

  it.each([200, 503])("is loading until the first read ends with %s", async (status) => {
    const { state, standing } = setup();
    state.status = status;
    expect(standing.loading()).toBe(true);
    const drop = standing.watchSocket()(LOGIN);
    expect(standing.loading()).toBe(true);
    await advance();
    expect(standing.loading()).toBe(false);
    drop();
  });

  it.each([403, 503])("retries a failed read %s after 30 and 60 seconds only", async (status) => {
    const { fetchFn, state, standing } = setup();
    state.status = status;
    const drop = standing.watchSocket()(LOGIN);
    await advance(29_999);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(fetchFn).toHaveBeenCalledTimes(4);
    await advance(600_000);
    expect(fetchFn).toHaveBeenCalledTimes(6);
    expect(standing.current()).toBeNull();
    drop();

    const close = standing.watchSocket()({ ...LOGIN });
    await advance();
    state.status = 200;
    await advance(30_000);
    expect(standing.current()?.personalized).toBe(true);
    await advance(600_000);
    expect(fetchFn).toHaveBeenCalledTimes(10);
    close();
  });

  it("does not retry after the connection is lost", async () => {
    const { fetchFn, state, standing } = setup();
    state.status = 503;
    const drop = standing.watchSocket()(LOGIN);
    await advance();
    drop();
    await advance(600_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("waits for contacts that take longer than 6 seconds", async () => {
    const { fetchFn, standing } = setup();
    fetchFn.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          setTimeout(() => {
            resolve(profile());
          }, 7_000);
        }),
    );
    const close = standing.watchSocket()(LOGIN);
    await advance(7_000);
    expect(standing.current()?.personalized).toBe(true);
    close();
  });

  it("discards old in-flight traffic after revocation, local rebind or different scopes", async () => {
    const { state, standing, fetchFn } = setup();
    let finish!: (response: Response) => void;
    fetchFn.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const obsolete = standing.watchSocket();
    const oldRelease = obsolete(LOGIN);
    standing.setSession(LOGIN.characterId, LOGIN.createdAt);
    obsolete(LOGIN);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(standing.current()).toBeNull();
    state.corporationId = 3;
    const close = standing.watchSocket()({ ...LOGIN, key: "new scope" });
    await advance();
    oldRelease();
    finish(profile(2));
    await advance();
    expect(standing.current()?.affiliation.corporationId).toBe(3);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    close();
    const different = standing.watchSocket()({ ...LOGIN, key: "other scope" });
    expect(standing.current()).toBeNull();
    await advance();
    expect(fetchFn).toHaveBeenCalledTimes(5);
    different();
  });

  it("ends access at the known auth deadline even if the socket never signals close", async () => {
    const { standing } = setup();
    const changed = vi.fn();
    standing.subscribe(changed);
    standing.watchSocket()({ ...LOGIN, expiresAt: Date.now() + 20_000 });
    await advance(19_999);
    expect(standing.current()?.personalized).toBe(true);
    expect(changed).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(standing.current()).toBeNull();
    expect(changed).toHaveBeenCalledTimes(3);
  });
});
