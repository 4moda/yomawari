import { describe, expect, it } from "vitest";
import {
  RUN_KILLMAIL_FEED_TOKEN,
  RunKillmailFeed,
} from "../application/activity/run-killmail-feed.usecase";
import { KILLMAIL_FILES_TOKEN } from "../application/activity/killmail-files.port";
import { Container } from "../di/container";
import { R2z2StateRepository } from "../infrastructure/activity/r2z2-state.repository";
import { registerLocalFeed } from "./local-feed.registry";

describe("registerLocalFeed", () => {
  it("does not synthesize empty histories after failing to open storage", () => {
    const container = new Container();
    const state = new R2z2StateRepository(":memory:");
    try {
      registerLocalFeed(container, state, true);
      expect(container.resolve(KILLMAIL_FILES_TOKEN).systemKillmails(30000010)).toBeNull();
    } finally {
      state.close();
    }
  });

  it("resolves the Feed consumer and its enrichment adapters without API core registration", () => {
    const container = new Container();
    const state = new R2z2StateRepository(":memory:");
    try {
      registerLocalFeed(container, state);
      expect(container.resolve(RUN_KILLMAIL_FEED_TOKEN)).toBeInstanceOf(RunKillmailFeed);
    } finally {
      state.close();
    }
  });
});
