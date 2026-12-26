/**
 * Path of the logged-in user's registered Ansiblex jump bridges.
 * GET returns the saved jump bridges (empty list when unsaved); PUT replaces them.
 * Requires an active session. Errors: ApiErrorResponse (api-error.ts).
 */
export const JUMP_BRIDGES_PATH = "/api/v1/characters/:characterId/jump-bridges";

export const JUMP_BRIDGES_SYNC_PATH = `${JUMP_BRIDGES_PATH}/sync`;

export function jumpBridgesPath(characterId: number): string {
  return `/api/v1/characters/${String(characterId)}/jump-bridges`;
}

export function jumpBridgesSyncPath(characterId: number): string {
  return `${jumpBridgesPath(characterId)}/sync`;
}

/** Maximum number of Ansiblex jump bridges one owner may register. */
export const JUMP_BRIDGES_MAX = 200;

/** A two-way Ansiblex jump bridge, normalized with `from < to`. */
export interface JumpBridgeDto {
  readonly from: number;
  readonly to: number;
  readonly kind: "jumpBridge";
}

/** Body of `GET /api/v1/characters/:characterId/jump-bridges` and successful `PUT`. */
export interface JumpBridgesResponse {
  readonly bridges: readonly JumpBridgeDto[];
  /** Only in the `GET` answer: whether the client should ask for a sync now. */
  readonly syncDue?: boolean;
}

/** One Ansiblex pair supplied in `PUT`; order of `from` and `to` does not matter. */
export interface JumpBridgePairInput {
  readonly from: number;
  readonly to: number;
}

/** Body of `PUT /api/v1/characters/:characterId/jump-bridges`. */
export interface PutJumpBridgesRequest {
  readonly bridges: readonly JumpBridgePairInput[];
}
