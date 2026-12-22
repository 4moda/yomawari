import { describe, expectTypeOf, it } from "vitest";
import type { LogFile, LogFolder, LogFolders, LogTextChunk } from "./log-folder.port";

describe("LogFolder", () => {
  it("opens readable file snapshots and never writes them", () => {
    expectTypeOf<keyof LogFolder>().toEqualTypeOf<
      "name" | "mayRead" | "askToRead" | "fileNames" | "open"
    >();
    expectTypeOf<ReturnType<LogFolder["open"]>>().toEqualTypeOf<Promise<LogFile>>();
    expectTypeOf<ReturnType<LogFile["readRange"]>>().toEqualTypeOf<Promise<LogTextChunk>>();
    expectTypeOf<ReturnType<LogFolders["choose"]>>().toEqualTypeOf<Promise<LogFolder | null>>();
  });
});
