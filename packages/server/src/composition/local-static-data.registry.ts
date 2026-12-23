import { ACTIVITY_SOURCE_TOKEN } from "../application/activity/activity-source.port";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  GetSystemActivityUseCase,
} from "../application/activity/get-system-activity.usecase";
import {
  GET_SOVEREIGNTY_FILE_TOKEN,
  GetSovereigntyFileUseCase,
} from "../application/diplomacy/get-sovereignty-file.usecase";
import type { Container } from "../di/container";
import { EsiActivityClient } from "../infrastructure/activity/esi-activity.client";
import {
  ACTIVITY_CONTROLLER_TOKEN,
  ActivityController,
} from "../presentation/activity/activity.controller";
import {
  SOVEREIGNTY_CONTROLLER_TOKEN,
  SovereigntyController,
} from "../presentation/diplomacy/sovereignty.controller";

/**
 * The local server answers data/sovereignty.json and data/activity.json from ESI. In the cloud the
 * static-data Lambda writes them. The core registry supplies the sovereignty source.
 */
export function registerLocalStaticData(container: Container): void {
  container.register(ACTIVITY_SOURCE_TOKEN, { useClass: EsiActivityClient });
  container.register(GET_SYSTEM_ACTIVITY_USECASE_TOKEN, { useClass: GetSystemActivityUseCase });
  container.register(ACTIVITY_CONTROLLER_TOKEN, { useClass: ActivityController });
  container.register(GET_SOVEREIGNTY_FILE_TOKEN, { useClass: GetSovereigntyFileUseCase });
  container.register(SOVEREIGNTY_CONTROLLER_TOKEN, { useClass: SovereigntyController });
}
