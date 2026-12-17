// Types the keys of t() from the English resources: a missing or misspelled key fails typecheck.
// https://www.i18next.com/overview/typescript
import type common from "./en/common.json";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "common";
    resources: { common: typeof common };
    // Check the key even when t() is given a default value.
    strictKeyChecks: true;
  }
}
