import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import {
  DELETE_SAVED_DATA_USECASE_TOKEN,
  type DeleteSavedDataUseCase,
} from "../../application/identity/delete-saved-data.usecase";
import type { AuthCookieValues } from "./auth.controller";

/** Deleting what the server keeps for the logged-in character. */
@injectable()
export class SavedDataController {
  constructor(
    @inject(DELETE_SAVED_DATA_USECASE_TOKEN) private readonly deletion: DeleteSavedDataUseCase,
  ) {}

  /** False when the session ended before. Rejects when a step failed: it can be asked again. */
  delete(
    cookies: AuthCookieValues,
    onEnd?: (id: SessionId) => void,
    afterRemoved?: (id: SessionId) => Promise<void>,
  ): Promise<boolean> {
    return this.deletion.execute(cookies.session ?? null, onEnd, afterRemoved);
  }
}

export const SAVED_DATA_CONTROLLER_TOKEN = createToken<SavedDataController>(
  "identity.SavedDataController",
);
