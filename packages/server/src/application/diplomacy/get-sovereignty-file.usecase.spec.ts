import { expect, it } from "vitest";
import { createSovereignty } from "@yomawari/shared/domain/diplomacy/sovereignty.entity";
import { GetSovereigntyFileUseCase } from "./get-sovereignty-file.usecase";

const nobody = { allianceId: null, corporationId: null, factionId: null };

it("lists the held systems by id", async () => {
  const alliance = { ...nobody, systemId: 30004759, allianceId: 99000001, corporationId: 98000001 };
  const faction = { ...nobody, systemId: 30000144, factionId: 500001 };
  const file = await new GetSovereigntyFileUseCase({
    fetchSovereigntyMap: () =>
      Promise.resolve(
        [alliance, { ...nobody, systemId: 30000142 }, faction].map(createSovereignty),
      ),
  }).execute();
  expect(file).toEqual({ formatVersion: 1, sovereignties: [faction, alliance] });
});
