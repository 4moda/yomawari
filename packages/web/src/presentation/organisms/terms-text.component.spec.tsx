import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { TERMS_VERSION } from "@yomawari/shared/terms";
import copy from "../../locales/en/terms.json";
import { TermsText } from "./terms-text.component";

it("shows the version and every paragraph", () => {
  render(<TermsText />);

  expect(screen.getByText(`Version ${TERMS_VERSION}`)).toBeTruthy();
  for (const { heading, text } of copy.sections) {
    expect(screen.getByRole("heading", { level: 3, name: heading })).toBeTruthy();
    for (const paragraph of text) expect(screen.getByText(paragraph)).toBeTruthy();
  }
  expect(screen.getByText(copy.contact.text)).toBeTruthy();
  expect(screen.getByRole("link", { name: copy.contact.link }).getAttribute("href")).toBe(
    "https://github.com/4moda/yomawari/discussions",
  );
});
