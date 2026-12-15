import { describe, expect, it, vi } from "vitest";
import { createSovereignty } from "@yomawari/domain/diplomacy/sovereignty.entity";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { AllianceSource } from "./alliance-source.port";
import { GetSovereigntyHolderUseCase } from "./get-sovereignty-holder.usecase";

const map = [
  createSovereignty({
    systemId: 30004759,
    allianceId: 99000001,
    corporationId: null,
    factionId: null,
  }),
  createSovereignty({
    systemId: 30000142,
    allianceId: null,
    corporationId: null,
    factionId: 500001,
  }),
];

function make() {
  const fetchAlliance = vi.fn<AllianceSource["fetchAlliance"]>(() =>
    Promise.resolve({ name: "Some Alliance", ticker: "SOME" }),
  );
  const usecase = new GetSovereigntyHolderUseCase(
    { fetchSovereigntyMap: () => Promise.resolve(map) },
    { fetchAlliance },
  );
  return { usecase, fetchAlliance };
}

describe("GetSovereigntyHolderUseCase", () => {
  it("names the alliance that holds the system", async () => {
    expect(await make().usecase.execute(toSystemId(30004759))).toEqual({
      allianceId: 99000001,
      name: "Some Alliance",
      ticker: "SOME",
    });
  });

  it("has no holder where no alliance holds the system", async () => {
    const { usecase, fetchAlliance } = make();

    expect(await usecase.execute(toSystemId(30000142))).toBeNull();
    expect(await usecase.execute(toSystemId(30002187))).toBeNull();
    expect(fetchAlliance).not.toHaveBeenCalled();
  });
});
