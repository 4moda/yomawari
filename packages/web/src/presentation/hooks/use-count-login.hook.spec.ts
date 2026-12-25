import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Analytics } from "../../application/analytics.port";
import { AnalyticsProvider } from "../providers/analytics.provider";
import { loginStarted, useCountLogin } from "./use-count-login.hook";

const count = vi.fn();
const analytics: Analytics = {
  choice: () => "allowed",
  choose: () => undefined,
  forget: () => undefined,
  count,
  countProblem: () => undefined,
  configure: () => undefined,
  subscribe: () => () => undefined,
};
const wrapper = ({ children }: { readonly children: ReactNode }) =>
  createElement(AnalyticsProvider, { analytics, children });
const open = (loggedIn: boolean) => {
  renderHook(
    () => {
      useCountLogin(loggedIn);
    },
    { wrapper },
  ).unmount();
};

beforeEach(() => {
  sessionStorage.clear();
  count.mockClear();
});

it("counts a login once, and not a visit that was already logged in", () => {
  open(true);
  expect(count).not.toHaveBeenCalled();

  loginStarted();
  open(false);
  expect(count).not.toHaveBeenCalled();
  open(true);
  open(true);
  expect(count).toHaveBeenCalledExactlyOnceWith("login");
});
