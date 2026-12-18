import { act, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { expect, it, vi } from "vitest";
import type {
  LatestSnapshotRow,
  LatestSnapshotSource,
} from "../../application/latest-snapshot.port";
import { I18nProvider } from "../providers/i18n.provider";
import { LocalLatestSnapshot } from "./local-latest-snapshot.component";

it("starts once per verified mount under StrictMode and aborts when the view closes", async () => {
  let resolve: (value: readonly LatestSnapshotRow[]) => void = () => {};
  const source = vi.fn<LatestSnapshotSource>().mockImplementation(
    () =>
      new Promise((answer) => {
        resolve = answer;
      }),
  );
  const preview = render(
    <StrictMode>
      <I18nProvider>
        <LocalLatestSnapshot source={source} universe={null} playerSystemId={null} />
      </I18nProvider>
    </StrictMode>,
  );
  await waitFor(() => {
    expect(source).toHaveBeenCalledOnce();
  });
  const signal = source.mock.calls[0]?.[0];
  expect(signal?.aborted).toBe(false);
  preview.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => {
    resolve([{ id: 1, systemId: 30000142, occurredAt: "2026-01-01T00:00:00.000Z" }]);
    await Promise.resolve();
  });
  expect(screen.queryByText(/30000142/)).toBeNull();
});

it("does not show character tabs or distances from a mismatched roster", async () => {
  const source = vi
    .fn<LatestSnapshotSource>()
    .mockResolvedValue([{ id: 1, systemId: 30000142, occurredAt: "2026-01-01T00:00:00.000Z" }]);
  const viewedCharacter = vi.fn();
  render(
    <I18nProvider>
      <LocalLatestSnapshot
        source={source}
        universe={null}
        playerSystemId={30000142}
        characterView={{
          activeCharacterId: 90000001,
          viewedCharacterId: 90000002,
          onViewCharacter: viewedCharacter,
          onlineLocations: [{ characterId: 90000002, systemId: 30000142 }],
          api: {
            me: vi.fn(),
            logout: vi.fn(),
            roster: vi.fn().mockResolvedValue({
              kind: "ok",
              value: {
                activeCharacterId: 90000002,
                characters: [{ characterId: 90000002, characterName: "Unexpected Pilot" }],
              },
            }),
          },
        }}
      />
    </I18nProvider>,
  );
  await screen.findByText(/could not load characters/i);
  expect(screen.queryAllByRole("tab")).toEqual([]);
  expect(screen.queryByText("Unexpected Pilot")).toBeNull();
  expect(screen.queryByText(/gate jumps/)).toBeNull();
  expect(screen.queryByText(/System 30000142/)).not.toBeNull();
  expect(viewedCharacter).not.toHaveBeenCalled();
  expect(source).toHaveBeenCalledOnce();
});
