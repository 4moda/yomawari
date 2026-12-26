import {
  toSessionId,
  type Session,
  type SessionId,
} from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { describe, expect, it, vi } from "vitest";
import { ConfirmCharacterOwnerUseCase } from "./confirm-character-owner.usecase";
import { DeleteSavedDataUseCase } from "./delete-saved-data.usecase";
import type { EveSso } from "./eve-sso.port";
import { LinkedCharactersUseCase, MAX_LINKED_CHARACTERS } from "./linked-characters.usecase";
import type { LinkedSession, LinkedSessionRepository } from "./linked-session-repository.port";
import { LoginUseCase, type FinishLoginResult } from "./login.usecase";
import type { SessionRepository } from "./session-repository.port";
import type { SessionSecrets } from "./session-secrets.port";
import { SessionUseCase } from "./session.usecase";

const MAIN = toCharacterId(90000001);
const SECOND = toCharacterId(90000002);
const THIRD = toCharacterId(90000003);

/** The application layer cannot use the infrastructure stores, so Maps do here. */
function fakeSessions(): SessionRepository {
  const saved = new Map<SessionId, Session>();
  const unused = () => Promise.reject(new Error("not used"));
  const get = (id: SessionId) => Promise.resolve(saved.get(id) ?? null);
  return {
    get,
    getMetadata: get,
    getVersioned: unused,
    put: (session) => Promise.resolve(void saved.set(session.id, session)),
    putIfVersion: unused,
    delete: (id) => Promise.resolve(void saved.delete(id)),
    takeForLogout: (id) => {
      const session = saved.get(id);
      saved.delete(id);
      return Promise.resolve(session ? () => Promise.resolve(session.refreshToken) : null);
    },
    idsOf: (characterId) =>
      Promise.resolve(
        [...saved.values()].filter((it) => it.characterId === characterId).map((it) => it.id),
      ),
    forgetIds: () => Promise.resolve(),
  };
}

function fakeLinks(): LinkedSessionRepository {
  const lists = new Map<SessionId, readonly LinkedSession[]>();
  return {
    get: (id) => Promise.resolve(lists.get(id) ?? []),
    put: (id, linked) => Promise.resolve(void lists.set(id, linked)),
    delete: (id) => Promise.resolve(void lists.delete(id)),
  };
}

/** The real use cases over stores in memory; the login code is `<character ID>` or `<ID>:<owner>`. */
function setup() {
  let time = new Date("2026-12-07T12:00:00Z");
  const now = () => time;
  const revoke = vi.fn<EveSso["revoke"]>(() => Promise.resolve());
  const sso: EveSso = {
    startLogin: () => ({ url: "https://sso.test/", state: "state", codeVerifier: "verifier" }),
    exchangeCode: (code) => {
      const [id = "", owner = "owner"] = code.split(":");
      return Promise.resolve({
        characterId: toCharacterId(Number(id)),
        characterName: `Pilot ${id}`,
        characterOwnerHash: owner,
        scopes: ["esi-location.read_location.v1"],
        refreshToken: `refresh-${id}`,
      });
    },
    refresh: () => Promise.reject(new Error("not used")),
    revoke,
  };
  let count = 0;
  const secrets: SessionSecrets = {
    newSecret: () => `secret-${String(++count)}`,
    idOf: (secret) => toSessionId(`id-${secret}`),
  };
  const stored = fakeSessions();
  const links = fakeLinks();
  const sessions = new SessionUseCase(stored, secrets, sso, null, links, now);
  const linked = new LinkedCharactersUseCase(links, stored, sessions);
  const deleted: string[] = [];
  const savedData = new DeleteSavedDataUseCase(
    sessions,
    stored,
    [{ delete: (ownerId) => Promise.resolve(void deleted.push(ownerId)) }],
    linked,
  );
  const owners = new Map<string, string>();
  const owner = new ConfirmCharacterOwnerUseCase(
    {
      get: (id) => Promise.resolve(owners.get(id) ?? null),
      put: (id, hash) => Promise.resolve(void owners.set(id, hash)),
      delete: (id) => Promise.resolve(void owners.delete(id)),
    },
    savedData,
  );
  const login = new LoginUseCase(sso, stored, secrets, null, null, owner, linked, now);
  const finish = (code: string | number, oldSecret: string | null, add = false) =>
    login.finish({
      code: String(code),
      state: "state",
      pending: { state: "state", codeVerifier: "verifier", add },
      oldSecret,
    });
  const logIn = async (code: string | number, oldSecret: string | null = null) => {
    const result = await finish(code, oldSecret);
    if (result.kind !== "loggedIn") throw new Error(`Not logged in: ${result.kind}`);
    return result.secret;
  };
  const mainOf = async (secret: string) => {
    const main = await sessions.current(secret);
    if (main === null) throw new Error("No session");
    return main;
  };
  const names = async (secret: string) =>
    (await linked.of(await mainOf(secret))).map(({ characterId, session }) =>
      session === null ? `${String(characterId)} ended` : String(characterId),
    );
  const idOf = async (secret: string, characterId = SECOND): Promise<SessionId | undefined> =>
    (await linked.sessionOf(await mainOf(secret), characterId))?.id;
  return {
    advance: (days: number) => (time = new Date(time.getTime() + days * 86_400_000)),
    add: (code: string | number, secret: string | null) => finish(code, secret, true),
    ...{ deleted, idOf, linked, links, logIn, mainOf, names, revoke, savedData, sessions, stored },
  };
}

const reason = (result: FinishLoginResult) =>
  result.kind === "failed" ? result.reason : result.kind;

describe("LinkedCharactersUseCase", () => {
  it("adds characters to the session, which stays the browser's", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    expect(reason(await t.add(SECOND, secret))).toBe("added");
    expect(reason(await t.add(THIRD, secret))).toBe("added");
    expect((await t.mainOf(secret)).characterId).toBe(MAIN);
    expect(await t.names(secret)).toEqual(["90000002", "90000003"]);
    const main = await t.mainOf(secret);
    expect((await t.linked.sessionOf(main, MAIN))?.id).toBe(main.id);
    expect((await t.linked.sessionOf(main, THIRD))?.characterId).toBe(THIRD);
    expect(await t.linked.sessionOf(main, toCharacterId(90000009))).toBeNull();
  });

  it("does not show one browser the characters of another", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    await t.add(SECOND, secret);
    const elsewhere = await t.logIn(SECOND);
    expect(await t.names(elsewhere)).toEqual([]);
    expect(await t.linked.sessionOf(await t.mainOf(elsewhere), MAIN)).toBeNull();
  });

  it("needs an active session to add to", async () => {
    const t = setup();
    expect(reason(await t.add(SECOND, null))).toBe("no_session_to_add_to");
    expect(reason(await t.add(SECOND, "unknown"))).toBe("no_session_to_add_to");
    const secret = await t.logIn(MAIN);
    t.advance(30);
    expect(reason(await t.add(SECOND, secret))).toBe("no_session_to_add_to");
  });

  it("replaces the login of a character that was added before, in its place", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    await t.add(SECOND, secret);
    await t.add(THIRD, secret);
    const before = await t.idOf(secret);
    await t.add(SECOND, secret);
    expect(await t.names(secret)).toEqual(["90000002", "90000003"]);
    expect(await t.idOf(secret)).not.toBe(before);
    expect(before && (await t.stored.get(before))).toBeNull();
  });

  it("treats adding the main character as a new login of it, and keeps the others", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    await t.add(SECOND, secret);
    const again = await t.add(MAIN, secret);
    if (again.kind !== "loggedIn") throw new Error(again.kind);
    expect(await t.sessions.current(secret)).toBeNull();
    expect(await t.names(again.secret)).toEqual(["90000002"]);
  });

  it("takes a character off the list when it becomes the main one", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    await t.add(SECOND, secret);
    await t.add(THIRD, secret);
    const old = await t.idOf(secret);
    const next = await t.logIn(SECOND, secret);
    expect(await t.names(next)).toEqual(["90000003"]);
    expect(old && (await t.stored.get(old))).toBeNull();
  });

  it("keeps a character whose own login ended, to log in again", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    await t.add(SECOND, secret);
    t.advance(20);
    const renewed = await t.logIn(MAIN, secret);
    t.advance(15);
    expect(await t.names(renewed)).toEqual(["90000002 ended"]);
    expect(await t.linked.sessionOf(await t.mainOf(renewed), SECOND)).toBeNull();
  });

  it("removes one character here, with its login but not its saved data", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    await t.add(SECOND, secret);
    await t.add(THIRD, secret);
    const elsewhere = await t.logIn(SECOND);
    await t.linked.remove(await t.mainOf(secret), SECOND);
    await t.linked.remove(await t.mainOf(secret), SECOND);
    expect(await t.names(secret)).toEqual(["90000003"]);
    expect(t.revoke.mock.calls).toEqual([["refresh-90000002"]]);
    expect(t.deleted).toEqual([]);
    expect(await t.sessions.current(elsewhere)).not.toBeNull();
  });

  it("logs every character of the browser out together", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    await t.add(SECOND, secret);
    const [main, second] = [(await t.mainOf(secret)).id, await t.idOf(secret)];
    await t.sessions.logOut(secret);
    expect(t.revoke.mock.calls).toEqual([["refresh-90000001"], ["refresh-90000002"]]);
    expect(second && (await t.stored.get(second))).toBeNull();
    expect(await t.links.get(main)).toEqual([]);
  });

  it("deletes the saved data of every character logged in here", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    await t.add(SECOND, secret);
    expect(await t.savedData.execute(secret)).toBe(true);
    expect(t.deleted).toEqual(["character:90000002", "character:90000001"]);
  });

  it("gives the previous owner of a character nothing of the new one's", async () => {
    const t = setup();
    const previous = await t.logIn(MAIN);
    await t.add(`${String(SECOND)}:previous`, previous);
    const next = await t.logIn(`${String(SECOND)}:next`);
    expect(await t.names(previous)).toEqual(["90000002 ended"]);
    t.deleted.length = 0;
    await t.savedData.execute(previous);
    expect(t.deleted).toEqual(["character:90000001"]);
    expect(await t.sessions.current(next)).not.toBeNull();
  });

  it("gives the new owner of a main character none of the characters added to it", async () => {
    const t = setup();
    const previous = await t.logIn(`${String(MAIN)}:previous`);
    await t.add(SECOND, previous);
    // Even in the same browser, with the old cookie.
    const next = await t.logIn(`${String(MAIN)}:next`, previous);
    expect(await t.names(next)).toEqual([]);
  });

  it("has a limit, up to which a character can still be renewed", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    for (let i = 0; i < MAX_LINKED_CHARACTERS; i += 1) await t.add(SECOND + i, secret);
    expect(reason(await t.add(SECOND + MAX_LINKED_CHARACTERS, secret))).toBe("too_many_characters");
    expect(reason(await t.add(SECOND, secret))).toBe("added");
    expect(await t.names(secret)).toHaveLength(MAX_LINKED_CHARACTERS);
  });

  it("keeps no login that it could not list", async () => {
    const t = setup();
    const secret = await t.logIn(MAIN);
    const put = vi.spyOn(t.stored, "put");
    vi.spyOn(t.links, "put").mockRejectedValueOnce(new Error("store down"));
    await expect(t.add(SECOND, secret)).rejects.toThrow("store down");
    const id = put.mock.calls[0]?.[0].id;
    expect(id && (await t.stored.get(id))).toBeNull();
  });
});
