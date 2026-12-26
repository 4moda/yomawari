import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Ads, AdUnit } from "../../application/ads.port";
import type { Analytics, AnalyticsChoice } from "../../application/analytics.port";
import { AnalyticsProvider } from "../providers/analytics.provider";
import { AdBanner } from "./ad-banner.component";

const banner = () => screen.queryByRole("complementary", { name: "Advertisements" });

async function show(unit: AdUnit | null) {
  let choice: AnalyticsChoice = null;
  let changed: () => void = () => undefined;
  const analytics: Analytics = {
    choice: () => choice,
    choose: (answer) => {
      choice = answer;
      changed();
    },
    forget: () => undefined,
    count: () => undefined,
    countProblem: () => undefined,
    configure: () => undefined,
    subscribe: (onChange) => {
      changed = onChange;
      return () => undefined;
    },
  };
  const ads = { load: vi.fn<Ads["load"]>(() => Promise.resolve(unit)), fill: vi.fn<Ads["fill"]>() };
  render(
    <AnalyticsProvider analytics={analytics}>
      <AdBanner ads={ads} />
    </AnalyticsProvider>,
  );
  const answer = async (value: "allowed" | "refused") => {
    await act(async () => {
      analytics.choose(value);
      await Promise.resolve();
    });
  };
  await act(() => Promise.resolve());
  return { ads, answer };
}

describe("AdBanner", () => {
  it("shows and fills one ad only while the visitor allows it", async () => {
    const { ads, answer } = await show({ client: "ca-pub-1", slot: "2" });
    await answer("refused");
    expect(ads.load).not.toHaveBeenCalled();
    expect(banner()).toBeNull();

    await answer("allowed");
    const place = banner()?.querySelector("ins.adsbygoogle");
    expect(place?.getAttribute("data-ad-client")).toBe("ca-pub-1");
    expect(place?.getAttribute("data-ad-slot")).toBe("2");
    expect(ads.fill).toHaveBeenCalledOnce();

    await answer("refused");
    expect(banner()).toBeNull();
  });

  it("shows nothing on a site without ads", async () => {
    const { ads, answer } = await show(null);
    await answer("allowed");
    expect(banner()).toBeNull();
    expect(ads.fill).not.toHaveBeenCalled();
  });
});
