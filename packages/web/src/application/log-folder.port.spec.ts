import { describe, expectTypeOf, it } from "vitest";
import type { LogFolder, LogFolders } from "./log-folder.port";

describe("LogFolder", () => {
  it("reads files and never writes them", () => {
    expectTypeOf<keyof LogFolder>().toEqualTypeOf<
      "name" | "mayRead" | "askToRead" | "fileNames" | "read"
    >();
    expectTypeOf<ReturnType<LogFolders["choose"]>>().toEqualTypeOf<Promise<LogFolder | null>>();
  });
});
