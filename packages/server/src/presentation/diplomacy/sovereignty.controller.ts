import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { SovereigntyFile } from "@yomawari/shared/diplomacy";
import {
  GET_SOVEREIGNTY_FILE_TOKEN,
  type GetSovereigntyFileUseCase,
} from "../../application/diplomacy/get-sovereignty-file.usecase";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";

/** data/sovereignty.json of the local server. In the cloud, a scheduled Lambda writes the file. */
@injectable()
export class SovereigntyController {
  constructor(
    @inject(GET_SOVEREIGNTY_FILE_TOKEN) private readonly get: GetSovereigntyFileUseCase,
  ) {}

  async file(): Promise<SovereigntyFile | ApiErrorResponse> {
    try {
      return await this.get.execute();
    } catch {
      return apiError("unavailable", "Sovereignty data is temporarily unavailable");
    }
  }
}

export const SOVEREIGNTY_CONTROLLER_TOKEN = createToken<SovereigntyController>(
  "diplomacy.SovereigntyController",
);
