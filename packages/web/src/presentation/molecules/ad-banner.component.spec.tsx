import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Ads, AdUnit } from "../../application/ads.port";
import { AdBanner } from "./ad-banner.component";

const banner = () => screen.queryByRole("complementary", { name: "Advertisements" });
const options = () => screen.queryByRole("button", { name: "Ad privacy settings" });

async function show(unit: AdUnit | null) {
  const ads = {
    load: vi.fn<Ads["load"]>(() => Promise.resolve(unit)),
    fill: vi.fn<Ads["fill"]>(),
    whenReady: vi.fn<Ads["whenReady"]>(),
    askAgain: vi.fn<Ads["askAgain"]>(),
  };
  render(<AdBanner ads={ads} />);
  await act(() => Promise.resolve());
  return ads;
}

describe("AdBanner", () => {
  it("fills one ad, and offers Google's question again once it can", async () => {
    const ads = await show({ client: "ca-pub-1", slot: "2" });
    const place = banner()?.querySelector("ins.adsbygoogle");
    expect(place?.getAttribute("data-ad-client")).toBe("ca-pub-1");
    expect(place?.getAttribute("data-ad-slot")).toBe("2");
    expect(ads.fill).toHaveBeenCalledOnce();
    expect(options()).toBeNull();

    act(() => {
      ads.whenReady.mock.calls[0]?.[0]();
    });
    fireEvent.click(screen.getByRole("button", { name: "Ad privacy settings" }));
    expect(ads.askAgain).toHaveBeenCalledOnce();
  });

  it("shows nothing on a site without ads", async () => {
    const ads = await show(null);
    expect(banner()).toBeNull();
    expect(ads.fill).not.toHaveBeenCalled();
  });
});
