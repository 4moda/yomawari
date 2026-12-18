/** Only public system/time data crosses into the isolated preview's view. */
export interface LatestSnapshotRow {
  readonly id: number;
  readonly systemId: number;
  readonly occurredAt: string;
}

export type LatestSnapshotSource = (
  signal: AbortSignal,
) => Promise<readonly LatestSnapshotRow[] | null>;
