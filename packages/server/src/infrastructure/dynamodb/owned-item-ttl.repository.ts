import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { ownedDataExpiresAt } from "@yomawari/shared/domain/shared-kernel/owned-data-lifetime.value";

/** The table's TTL attribute (epoch seconds) for an item keyed by OwnerId, used just now. */
export function ownedItemTtl(): { readonly ttl: AttributeValue.NMember } {
  const expiresAt = ownedDataExpiresAt(new Date()).getTime();
  return { ttl: { N: String(Math.ceil(expiresAt / 1000)) } };
}

/** DynamoDB may delete an item days after its TTL: until then it must read as missing. */
export function isExpiredItem(item: Record<string, AttributeValue>): boolean {
  // Items saved before the TTL was added have none until their owner logs in again.
  return item.ttl?.N !== undefined && Number(item.ttl.N) * 1000 <= Date.now();
}
