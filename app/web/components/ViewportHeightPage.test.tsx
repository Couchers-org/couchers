import { render, screen } from "@testing-library/react";
import { BOTTOM_NAV_BASE_HEIGHT } from "components/Navigation/constants";
import { useIsNativeEmbed } from "utils/nativeLink";

import ViewportHeightPage from "./ViewportHeightPage";

jest.mock("utils/nativeLink", () => ({
  ...jest.requireActual("utils/nativeLink"),
  useIsNativeEmbed: jest.fn(),
}));

const CONTENT = "page content";
const NATIVE_HEIGHT = "calc(100dvh - var(--nav-height, 3.5rem) - var(--cookie-banner-height, 0px))";
const WEB_HEIGHT = `calc(100dvh - var(--nav-height, 3.5rem) - ${BOTTOM_NAV_BASE_HEIGHT}px - env(safe-area-inset-bottom, 0px) - var(--cookie-banner-height, 0px))`;

function renderPage() {
  render(<ViewportHeightPage>{CONTENT}</ViewportHeightPage>);
  const className = screen.getByText(CONTENT).className.split(" ").pop();
  return Array.from(document.styleSheets)
    .flatMap((sheet) => Array.from(sheet.cssRules))
    .filter((rule) => rule instanceof CSSStyleRule && rule.selectorText === `.${className}`)
    .map((rule) => rule.cssText)
    .join("\n");
}

describe("ViewportHeightPage", () => {
  it("sizes itself for the native app when useIsNativeEmbed is true, without a prop from the caller", () => {
    jest.mocked(useIsNativeEmbed).mockReturnValue(true);

    const rules = renderPage();

    expect(rules).toContain(`height: ${NATIVE_HEIGHT};`);
    expect(rules).not.toContain(`height: ${WEB_HEIGHT};`);
  });

  it("subtracts the bottom nav on mobile web when useIsNativeEmbed is false, without a prop from the caller", () => {
    jest.mocked(useIsNativeEmbed).mockReturnValue(false);

    const rules = renderPage();

    expect(rules).toContain(`height: ${WEB_HEIGHT};`);
    expect(rules).not.toContain(`height: ${NATIVE_HEIGHT};`);
  });
});
