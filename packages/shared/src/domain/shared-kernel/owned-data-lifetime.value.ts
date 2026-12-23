/** How long the cloud keeps data saved by OwnerId after the owner's last login or change. */
export const OWNED_DATA_LIFETIME_DAYS = 365;

export function ownedDataExpiresAt(lastUsed: Date): Date {
  return new Date(lastUsed.getTime() + OWNED_DATA_LIFETIME_DAYS * 24 * 60 * 60 * 1000);
}
