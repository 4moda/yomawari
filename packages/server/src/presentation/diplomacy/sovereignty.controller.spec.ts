import { expect, it } from "vitest";
import { GetSovereigntyFileUseCase } from "../../application/diplomacy/get-sovereignty-file.usecase";
import { SovereigntyController } from "./sovereignty.controller";

it("answers with the file, or unavailable when ESI fails", async () => {
  const answer = (fetchSovereigntyMap: () => Promise<never[]>) =>
    new SovereigntyController(new GetSovereigntyFileUseCase({ fetchSovereigntyMap })).file();
  expect(await answer(() => Promise.resolve([]))).toEqual({ formatVersion: 1, sovereignties: [] });
  expect(await answer(() => Promise.reject(new Error("ESI answered 503")))).toMatchObject({
    error: { code: "unavailable" },
  });
});
