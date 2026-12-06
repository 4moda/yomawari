/** The SDE release the map was made from, as the SDE's `_sde` table gives it. */
export interface SdeVersion {
  readonly buildNumber: number;
  /** UTC, ISO 8601, for example "2026-12-02T11:06:48Z". */
  readonly releaseDate: string;
}

export class InvalidSdeVersionError extends Error {
  override readonly name = "InvalidSdeVersionError";
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** Checks the values and returns a frozen copy. */
export function createSdeVersion(props: SdeVersion): SdeVersion {
  const { buildNumber, releaseDate } = props;
  if (!Number.isSafeInteger(buildNumber) || buildNumber <= 0) {
    throw new InvalidSdeVersionError(
      `An SDE build number must be a positive integer, got ${String(buildNumber)}`,
    );
  }
  if (!ISO_UTC.test(releaseDate) || Number.isNaN(Date.parse(releaseDate))) {
    throw new InvalidSdeVersionError(
      `An SDE release date must be an ISO 8601 UTC time, got ${releaseDate}`,
    );
  }
  return Object.freeze({ buildNumber, releaseDate });
}
