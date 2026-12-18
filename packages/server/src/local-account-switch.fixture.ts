import type { Container } from "./di/container";
import { createLocalAccountCore, type LocalAccountCoreOptions } from "./local-account-core";

/** Existing fake SSO/browser callers use the isolated account core without attaching a host. */
export function createLocalAccountSwitchFixture(
  container: Container,
  options: LocalAccountCoreOptions,
) {
  return createLocalAccountCore(container, options);
}
