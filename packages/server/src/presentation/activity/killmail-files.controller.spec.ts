import { describe, expect, it } from "vitest";
import type { KillmailFilesController } from "./killmail-files.controller";

describe("killmail files controller", () => {
  it("allows files that are not yet available", () => {
    const files: KillmailFilesController = {
      latestKillmails: () => null,
      systemKillmails: () => null,
    };
    expect(files.latestKillmails(0)).toBeNull();
  });
});
