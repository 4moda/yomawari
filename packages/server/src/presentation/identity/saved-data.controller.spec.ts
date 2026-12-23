import { expect, it, vi } from "vitest";
import type { DeleteSavedDataUseCase } from "../../application/identity/delete-saved-data.usecase";
import { SavedDataController } from "./saved-data.controller";

it("hands the session secret on, and says whether there was a session", async () => {
  const execute = vi.fn<DeleteSavedDataUseCase["execute"]>((secret) =>
    Promise.resolve(secret === "secret"),
  );
  const controller = new SavedDataController({ execute } as unknown as DeleteSavedDataUseCase);
  const onEnd = () => undefined;
  const afterRemoved = () => Promise.resolve();

  expect(
    await controller.delete({ login: undefined, session: "secret" }, onEnd, afterRemoved),
  ).toBe(true);
  expect(execute).toHaveBeenCalledWith("secret", onEnd, afterRemoved);
  expect(await controller.delete({ login: undefined, session: undefined })).toBe(false);
});
