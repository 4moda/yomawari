import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_FEED_FILTER } from "../../domain/report-feed.service";
import { useFeedFilter } from "./use-feed-filter.hook";

const KEY = "yomawari.feed-filter";

describe("useFeedFilter", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("starts with the default and remembers each choice for the next visit", () => {
    const first = renderHook(() => useFeedFilter());
    expect(first.result.current[0]).toEqual(DEFAULT_FEED_FILTER);

    act(() => {
      first.result.current[1]({ sort: "newest", kind: "intel", maxJumps: null, characterId: 2 });
    });

    expect(renderHook(() => useFeedFilter()).result.current[0]).toEqual({
      sort: "newest",
      kind: "intel",
      maxJumps: null,
      characterId: 2,
    });
  });

  it('reads the "zkillboard" stored by earlier versions as "killmail"', () => {
    window.localStorage.setItem(KEY, '{"sort":"newest","kind":"zkillboard","maxJumps":5}');

    expect(renderHook(() => useFeedFilter()).result.current[0]).toEqual({
      sort: "newest",
      kind: "killmail",
      maxJumps: 5,
      characterId: null,
    });
  });

  it.each([
    "not json",
    "null",
    "3",
    '{"sort":"far","kind":"losses","maxJumps":"5"}',
    '{"maxJumps":-1}',
    '{"maxJumps":7}',
    '{"characterId":"2"}',
  ])("takes the default for a stored %s", (stored) => {
    window.localStorage.setItem(KEY, stored);

    expect(renderHook(() => useFeedFilter()).result.current[0]).toEqual(DEFAULT_FEED_FILTER);
  });
});
