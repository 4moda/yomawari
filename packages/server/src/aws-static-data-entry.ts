import { log, schedulerExecutionId } from "./utils/logger";
import { S3Client } from "@aws-sdk/client-s3";
import { GetSystemActivityUseCase } from "./application/activity/get-system-activity.usecase";
import { GetSovereigntyFileUseCase } from "./application/diplomacy/get-sovereignty-file.usecase";
import {
  PublishStaticDataUseCase,
  type StaticDataFile,
} from "./application/static-data/publish-static-data.usecase";
import { parseActivityFile } from "./infrastructure/activity/activity-file.loader";
import { EsiActivityClient } from "./infrastructure/activity/esi-activity.client";
import { SdeClient } from "./infrastructure/cartography/sde.client";
import { convertSde } from "./infrastructure/cartography/sde-map.loader";
import { parseUniverseFile } from "./infrastructure/cartography/universe-file.repository";
import { EsiDiplomacyClient } from "./infrastructure/diplomacy/esi-diplomacy.client";
import { parseSovereigntyFile } from "./infrastructure/diplomacy/sovereignty-file.loader";
import { parseShipNameFile } from "./infrastructure/intel/ship-name-file.repository";
import { convertShipNames } from "./infrastructure/intel/ship-name.loader";
import {
  S3StaticDataRepository,
  type StaticDataS3Client,
} from "./infrastructure/static-data/s3-static-data.repository";

const S3_TIMEOUT_MS = 20_000;

/** One entry per schedule (infra/ph/eventbridge-scheduler-static-data.template.yaml). Each fetches everything anew. */
const JOBS: Readonly<Record<string, () => Promise<StaticDataFile[]>>> = {
  async sde() {
    const tables = await new SdeClient().fetchTables();
    return [
      {
        name: "universe.json",
        content: convertSde(tables), // Ends with loadStarMap, so the domain rules hold.
        count: (json) => {
          const { systems, stargates } = parseUniverseFile(json);
          return { systems: systems.length, stargates: stargates.length };
        },
      },
      {
        name: "ships.json",
        content: convertShipNames(tables),
        count: (json) => ({ ships: parseShipNameFile(json).ships.length }),
      },
    ];
  },
  async sovereignty() {
    return [
      {
        name: "sovereignty.json",
        content: await new GetSovereigntyFileUseCase(new EsiDiplomacyClient()).execute(),
        count: (json) => ({ systems: parseSovereigntyFile(json).length }),
      },
    ];
  },
  async activity() {
    return [
      {
        name: "activity.json",
        content: await new GetSystemActivityUseCase(new EsiActivityClient()).execute(),
        count: (json) => ({ systems: parseActivityFile(json).systemActivities.length }),
        mayShrink: true,
      },
    ];
  },
};

/** Each scheduled run starts afresh; a failed write can leave earlier files updated. */
export function createStaticDataLambdaHandler(
  env: Readonly<Record<string, string | undefined>>,
  createClient: (region: string) => StaticDataS3Client = (region) => new S3Client({ region }),
) {
  return async (event: unknown, context: { readonly invokedFunctionArn: string }) => {
    const phase = env["YOMAWARI_PHASE"];
    const region = env["AWS_REGION"];
    if ((phase !== "dev" && phase !== "prd") || !region)
      throw new Error("Invalid static-data configuration.");
    const account = new RegExp(
      `^arn:aws:lambda:${region}:([0-9]{12}):function:eve-yomawari-${phase}-static-data:live$`,
    ).exec(context.invokedFunctionArn)?.[1];
    if (!account) throw new Error("static-data requires its same-Phase live alias.");
    const name = typeof event === "object" && event !== null && "job" in event ? event.job : null;
    const job = typeof name === "string" && Object.hasOwn(JOBS, name) ? JOBS[name] : undefined;
    if (typeof name !== "string" || !job) throw new Error("Unknown static-data job.");

    const executionId = schedulerExecutionId(event);
    const begun = performance.now();
    let stage = "initialize";
    try {
      const store = new S3StaticDataRepository(phase, account, createClient(region), S3_TIMEOUT_MS);
      stage = "collect";
      const files = await job();
      stage = "publish";
      const written = await new PublishStaticDataUseCase(store).execute(files);
      log.info({
        event: "static_data",
        schedulerExecutionId: executionId,
        job: name,
        written,
        durationMs: Math.round(performance.now() - begun),
      });
      return { written };
    } catch (error) {
      log.error({
        event: "static_data_failed",
        schedulerExecutionId: executionId,
        job: name,
        stage,
        durationMs: Math.round(performance.now() - begun),
      });
      throw error;
    }
  };
}

export const staticData = createStaticDataLambdaHandler(process.env);
