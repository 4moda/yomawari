import { expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import type { NamedKillmail } from "../../application/activity/killmail-files.port";
import { FeedNotificationClient } from "./feed-notification.client";
import { decodeFanoutNotification } from "./killmail-notification.client";

function kill(id: number, name = "Name"): NamedKillmail {
  const at = "2026-01-01T00:00:00.000Z";
  const victim = {
    characterId: toCharacterId(id),
    corporationId: null,
    allianceId: null,
    shipTypeId: null,
    shipGroupId: null,
  };
  return {
    killmail: {
      id,
      sequence: id,
      cursor: id,
      systemId: toSystemId(30_000_142),
      occurredAt: at,
      publishedAt: at,
      totalValue: 1,
      victim,
      attackers: [],
    },
    names: { [id]: name },
    tickers: {},
  };
}

it("writes a message that Fanout accepts, with the ID it reports", () => {
  const client = new FeedNotificationClient({ publish: vi.fn() });
  const { id, body } = client.compose([kill(1), kill(2)], true);
  expect(decodeFanoutNotification(body)?.id).toBe(id);
  expect(JSON.parse(body)).toMatchObject({
    replay: true,
    killmails: [{ id: 1 }, { id: 2 }],
    names: { 1: "Name", 2: "Name" },
  });
});

it("only lists the kills when they do not fit into one message", () => {
  const client = new FeedNotificationClient({ publish: vi.fn() });
  const { body } = client.compose([kill(1, "x".repeat(30_000)), kill(2)], false);
  expect(JSON.parse(body)).toMatchObject({
    killmails: [],
    names: {},
    omitted: [{ id: 1 }, { id: 2 }],
  });
  expect(decodeFanoutNotification(body)).not.toBeNull();
});

it("sends each saved message unchanged and in order", async () => {
  const publish = vi.fn(() => Promise.resolve());
  await new FeedNotificationClient({ publish }).publish(JSON.stringify(["new", "replay"]));
  expect(publish.mock.calls).toEqual([["new"], ["replay"]]);
});
