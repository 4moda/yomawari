import { expectTypeOf, it } from "vitest";
import type { SecurityBand as DomainSecurityBand } from "../domain/cartography/security-band.value";
import type { SecurityBand } from "./map";

it("has the bands of the domain", () => {
  expectTypeOf<SecurityBand>().toEqualTypeOf<DomainSecurityBand>();
});
