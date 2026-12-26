import { render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { LocationApi } from "../../application/location-api.port";
import { JumpBridgesApiProvider } from "../providers/jump-bridges-api.provider";
import { LocationApiProvider } from "../providers/location-api.provider";
import { CharacterWatch } from "./character-watch.component";

const inputs = { folder: null, ready: true, systems: null };

describe("CharacterWatch", () => {
  it("tells where the character is and its Ansiblex, until it is no longer watched", async () => {
    const current = vi.fn<LocationApi["current"]>(() =>
      Promise.resolve({ kind: "ok", value: { systemId: 30000142 } }),
    );
    const bridges = {
      get: () =>
        Promise.resolve({
          kind: "ok" as const,
          value: { bridges: [{ from: 1, to: 2, kind: "jumpBridge" as const }] },
        }),
    };
    const onChange = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <LocationApiProvider api={{ current }}>
        <JumpBridgesApiProvider api={bridges}>{children}</JumpBridgesApiProvider>
      </LocationApiProvider>
    );
    const { rerender, unmount } = render(
      <CharacterWatch characterId={7} inputs={null} onChange={onChange} />,
      { wrapper },
    );
    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith(
        7,
        expect.objectContaining({ jumpBridges: { status: "ok", pairs: [[1, 2]] } }),
      );
    });
    // Away from the game: nothing to ask.
    expect(current).not.toHaveBeenCalled();

    rerender(<CharacterWatch characterId={7} inputs={inputs} onChange={onChange} />);
    await waitFor(() => {
      expect(onChange.mock.lastCall?.[1]).toMatchObject({
        location: { location: { status: "located", systemId: 30000142 } },
      });
    });
    expect(current).toHaveBeenCalledExactlyOnceWith(7);
    unmount();
    expect(onChange).toHaveBeenLastCalledWith(7, null);
  });
});
