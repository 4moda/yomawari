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
