import { expect, it } from "vitest";
import { SOVEREIGNTY_SOURCE_TOKEN } from "../application/diplomacy/sovereignty-source.port";
import { Container } from "../di/container";
import {
  ACTIVITY_CONTROLLER_TOKEN,
  ActivityController,
} from "../presentation/activity/activity.controller";
import {
  SOVEREIGNTY_CONTROLLER_TOKEN,
  SovereigntyController,
} from "../presentation/diplomacy/sovereignty.controller";
import { registerLocalStaticData } from "./local-static-data.registry";

it("resolves both controllers with the core's sovereignty source", () => {
  const container = new Container();
  container.register(SOVEREIGNTY_SOURCE_TOKEN, {
    useValue: { fetchSovereigntyMap: () => Promise.resolve([]) },
  });
  registerLocalStaticData(container);
  expect(container.resolve(ACTIVITY_CONTROLLER_TOKEN)).toBeInstanceOf(ActivityController);
  expect(container.resolve(SOVEREIGNTY_CONTROLLER_TOKEN)).toBeInstanceOf(SovereigntyController);
});
