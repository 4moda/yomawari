import { apiError, isApiErrorResponse } from "@yomawari/shared/api-error";
import type { AccountId } from "@yomawari/shared/domain/identity/account.entity";
import {
  createSettings,
  InvalidSettingsError,
} from "@yomawari/shared/domain/identity/settings.entity";
import {
  localAccountSettingsOwner,
  type SqliteSettingsRepository,
} from "../infrastructure/identity/settings/sqlite-settings.repository";
import {
  parseSettingsUpdateBody,
  settingsDto,
  type SettingsController,
} from "../presentation/identity/settings.controller";

/** The character path is a guard, never a settings owner. Take the owner only from
 * the server's live binding. Missing rows are deliberately not backfilled on read or save. */
export function localAccountSettings(
  store: SqliteSettingsRepository,
  current: (secret: string | undefined) => Promise<{ readonly accountId: AccountId } | null>,
): Pick<SettingsController, "get" | "update"> {
  const missing = () => apiError("unavailable", "Account settings have not been initialized");
  return {
    async get(cookies) {
      const selected = await current(cookies.session);
      if (!selected) {
        return {
          body: apiError("unauthorized", "Login required"),
          clearSession: cookies.session !== undefined,
        };
      }
      const saved = await store.get(localAccountSettingsOwner(selected.accountId));
      return { body: saved ? settingsDto(saved) : missing(), clearSession: false };
    },
    async update(cookies, body) {
      const selected = await current(cookies.session);
      if (!selected) {
        return {
          body: apiError("unauthorized", "Login required"),
          clearSession: cookies.session !== undefined,
        };
      }
      const parsed = parseSettingsUpdateBody(body);
      if (isApiErrorResponse(parsed)) return { body: parsed, clearSession: false };
      try {
        const saved = createSettings({
          ...parsed,
          ownerId: localAccountSettingsOwner(selected.accountId),
        });
        return {
          body: store.updateAccount(selected.accountId, saved) ? settingsDto(saved) : missing(),
          clearSession: false,
        };
      } catch (error) {
        if (error instanceof InvalidSettingsError) {
          return { body: apiError("badRequest", error.message), clearSession: false };
        }
        throw error;
      }
    },
  };
}
