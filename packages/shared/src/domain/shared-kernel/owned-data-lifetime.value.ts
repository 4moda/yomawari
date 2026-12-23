/** How long the cloud keeps data saved by OwnerId after the owner's last login or change. */
export const OWNED_DATA_LIFETIME_DAYS = 365;

/** When data used at `lastUsed` expires, in epoch seconds (the form of the table's TTL). */
export function ownedDataExpirySeconds(lastUsed: Date): number {
  return Math.ceil(lastUsed.getTime() / 1000) + OWNED_DATA_LIFETIME_DAYS * 24 * 60 * 60;
}

/**
 * The store may delete data days after it expired: until then it must read as missing.
 * Data saved before it had an expiry has none until its owner logs in again.
 */
export function isOwnedDataExpired(expirySeconds: string | undefined, now: Date): boolean {
  return expirySeconds !== undefined && Number(expirySeconds) * 1000 <= now.getTime();
}
