import { afterEach, describe, expect, it, vi } from "vitest";
import { isApiErrorResponse } from "@yomawari/shared/api-error";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import type { JumpBridgeSetRepository } from "../../application/cartography/jump-bridge-set-repository.port";
import { JumpBridgesUseCase } from "../../application/cartography/jump-bridges.usecase";
import type { JumpBridgeSet } from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { createSolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import {
  ANSIBLEX_SCOPES,
  AnsiblexSourceError,
  type AnsiblexSource,
} from "../../application/cartography/ansiblex-source.port";
import { SyncAnsiblexUseCase } from "../../application/cartography/sync-ansiblex.usecase";
import { JumpBridgeController } from "./jump-bridge.controller";

function system(id: number, name: string, securityStatus: number) {
  return createSolarSystem({
    id: toSystemId(id),
    name,
    securityStatus,
    regionId: 10000002,
    constellationId: 20000020,
    position: { x: 0, y: 0, z: 0 },
    position2D: id >= 31000000 ? null : { x: 0, y: 0 },
  });
}

const jita = 30000142;
const perimeter = 30000144;
const delve = 30004759;
const thera = 31000005;

const graph = JumpGraph.build(
  [
    system(jita, "Jita", 0.945913),
    system(perimeter, "Perimeter", 0.954729),
    system(delve, "1DQ1-A", -0.35),
    system(thera, "Thera", -1.0),
  ],
  [],
);
const graphs = { load: vi.fn(() => Promise.resolve(graph)) };

function makeController(repo?: JumpBridgeSetRepository, source?: AnsiblexSource) {
  const saved = new Map<OwnerId, JumpBridgeSet>();
  const store: JumpBridgeSetRepository = repo ?? {
    get: (ownerId) => Promise.resolve(saved.get(ownerId) ?? null),
    put: (set) => Promise.resolve(void saved.set(set.ownerId, set)),
    delete: (ownerId) => Promise.resolve(void saved.delete(ownerId)),
  };
  const bridges = new JumpBridgesUseCase(store, graphs);
  return new JumpBridgeController(
    bridges,
    source ? new SyncAnsiblexUseCase(source, bridges, graphs) : null,
  );
}

const pilot = toCharacterId(90000001);

describe("JumpBridgeController", () => {
  it("returns an empty bridge list when nothing is saved yet", async () => {
    const controller = makeController();

    expect(await controller.get(pilot)).toEqual({ bridges: [], syncDue: true });
  });

  it("saves and returns normalized jump bridges as connections", async () => {
    const controller = makeController();

    const updated = await controller.update(pilot, {
      bridges: [{ from: delve, to: jita }],
    });

    expect(updated).toEqual({
      bridges: [{ from: jita, to: delve, kind: "jumpBridge" }],
    });
    expect(await controller.get(pilot)).toEqual({ ...updated, syncDue: true });
  });

  it.each<[string, unknown]>([
    ["undefined body", undefined],
    ["null body", null],
    ["array body", []],
    ["missing bridges", {}],
    ["non-array bridges", { bridges: "nope" }],
    ["non-object entry", { bridges: [123] }],
    ["null entry", { bridges: [null] }],
    ["non-numeric from", { bridges: [{ from: "30000142", to: delve }] }],
    ["non-numeric to", { bridges: [{ from: jita, to: "30004759" }] }],
    ["self-loop", { bridges: [{ from: jita, to: jita }] }],
    ["unknown system", { bridges: [{ from: jita, to: 30009999 }] }],
    ["wormhole system", { bridges: [{ from: jita, to: thera }] }],
    [
      "duplicate pair (reversed)",
      {
        bridges: [
          { from: jita, to: delve },
          { from: delve, to: jita },
        ],
      },
    ],
    ["non-positive system id", { bridges: [{ from: 0, to: delve }] }],
    ["fractional system id", { bridges: [{ from: 1.5, to: delve }] }],
  ])("returns badRequest for %s", async (_label, body) => {
    const controller = makeController();
    const result = await controller.update(pilot, body);

    expect(isApiErrorResponse(result) && result.error.code).toBe("badRequest");
  });

  it("rethrows unexpected repository errors", async () => {
    const broken: JumpBridgeSetRepository = {
      get: () => Promise.resolve(null),
      put: () => Promise.reject(new Error("database is locked")),
      delete: () => Promise.resolve(),
    };
    const controller = makeController(broken);

    await expect(
      controller.update(pilot, { bridges: [{ from: jita, to: perimeter }] }),
    ).rejects.toThrow("database is locked");
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Ansiblex sync", () => {
  const other = toCharacterId(90000002);
  const token = { characterId: pilot, accessToken: "synthetic", scopes: ANSIBLEX_SCOPES };
  const esi = { token, clearSession: false };
  const active = () => Promise.resolve(true);
  const valid = { systemId: delve, name: "1DQ1-A » Perimeter - Beacon name" };

  it("saves verified reciprocal structures once for the authenticated owner only", async () => {
    const find = vi
      .fn<AnsiblexSource["find"]>()
      .mockResolvedValue([valid, { systemId: perimeter, name: "Perimeter » 1DQ1-A" }]);
    const controller = makeController(undefined, { find });
    const previousOther = await controller.update(other, { bridges: [{ from: jita, to: delve }] });
    const result = await controller.sync(pilot, esi, active);
    expect(result).toEqual({ bridges: [{ from: perimeter, to: delve, kind: "jumpBridge" }] });
    expect(await controller.get(pilot)).toEqual({ ...result, syncDue: false });
    expect(await controller.get(other)).toEqual({ ...previousOther, syncDue: true });
    expect(find).toHaveBeenCalledExactlyOnceWith(pilot, token.accessToken);
  });

  it("never fetches another character or with a missing scope", async () => {
    const find = vi.fn<AnsiblexSource["find"]>().mockResolvedValue([valid]);
    const controller = makeController(undefined, { find });
    expect(await controller.sync(other, esi, active)).toMatchObject({
      error: { code: "forbidden" },
    });
    expect(
      await controller.sync(
        pilot,
        {
          ...esi,
          token: { ...token, scopes: ANSIBLEX_SCOPES.slice(0, 1) },
        },
        active,
      ),
    ).toMatchObject({ error: { code: "forbidden", reason: "scopeMissing" } });
    expect(find).not.toHaveBeenCalled();
  });

  it("keeps the previous set on invalid data or an ended session, including a late zero", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const find = vi
      .fn<AnsiblexSource["find"]>()
      .mockRejectedValueOnce(new Error("secret upstream error"))
      .mockResolvedValueOnce([valid, { systemId: delve, name: "Jita » Perimeter" }])
      .mockResolvedValueOnce([valid, { systemId: delve, name: "1DQ1-A » Thera" }])
      .mockResolvedValueOnce([]);
    const controller = makeController(undefined, { find });
    const previous = await controller.update(pilot, { bridges: [{ from: jita, to: delve }] });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(await controller.sync(pilot, esi, active)).toEqual({
        error: { code: "unavailable", message: "Ansiblex sync could not verify the results" },
      });
      expect(await controller.get(pilot)).toEqual({ ...previous, syncDue: true });
    }
    expect(warn.mock.calls.flat().join()).not.toContain("secret");
    expect(await controller.sync(pilot, esi, () => Promise.resolve(false))).toMatchObject({
      error: { code: "unauthorized" },
    });
    expect(await controller.get(pilot)).toEqual({ ...previous, syncDue: true });
  });

  it("asks for a new sync an hour after the last success, whatever failed since", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const find = vi
      .fn<AnsiblexSource["find"]>()
      .mockResolvedValueOnce([valid])
      .mockRejectedValueOnce(new Error("down"));
    const controller = makeController(undefined, { find });
    const hour = 60 * 60_000;
    await controller.sync(pilot, esi, active, () => 1);
    expect(await controller.get(pilot, () => hour)).toMatchObject({ syncDue: false });
    await controller.sync(pilot, esi, active, () => hour);
    expect(await controller.get(pilot, () => hour + 1)).toMatchObject({
      bridges: [{ from: perimeter, to: delve }],
      syncDue: true,
    });
  });

  it("logs one line with the failed step, whether reading or saving failed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const find = vi
      .fn<AnsiblexSource["find"]>()
      .mockRejectedValueOnce(new AnsiblexSourceError("sovereignty", "http_404"))
      .mockResolvedValueOnce([valid]);
    const store: JumpBridgeSetRepository = {
      get: () => Promise.resolve(null),
      put: () => Promise.reject(new RangeError("secret row")),
      delete: () => Promise.resolve(),
    };
    const controller = makeController(store, { find });
    await controller.sync(pilot, esi, active);
    await controller.sync(pilot, esi, active);
    expect(warn.mock.calls).toEqual([
      ["Ansiblex sync failed (event=ansiblex_sync_failed, stage=sovereignty, reason=http_404)"],
      [
        "Ansiblex sync failed (event=ansiblex_sync_failed, stage=resolve_or_save, reason=RangeError)",
      ],
    ]);
  });
});
