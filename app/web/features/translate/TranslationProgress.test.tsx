import { render, screen } from "@testing-library/react";
import wrapper from "test/hookWrapper";

import TranslationProgress from "./TranslationProgress";

jest.mock(
  "i18n/translationStats.gen.json",
  () => [
    { code: "de", translated_percent: 90 },
    { code: "fr", translated_percent: 0 },
    // Both Chinese variants (issue #8523: they must be distinctly named and
    // must NOT render the China flag).
    { code: "zh-Hans", translated_percent: 70 },
    { code: "zh-Hant", translated_percent: 65 },
  ],
  { virtual: true },
);

describe("TranslationProgress", () => {
  it("lists languages by their autonym (name in their own language)", async () => {
    render(<TranslationProgress />, { wrapper });

    expect(await screen.findByText("English")).toBeInTheDocument();
    expect(screen.getByText("Deutsch")).toBeInTheDocument();
    // The two Chinese variants are distinct, not conflated under one flag.
    expect(screen.getByText("中文（简体）")).toBeInTheDocument();
    expect(screen.getByText("中文（繁體）")).toBeInTheDocument();
  });

  it("shows the translation percentage of languages", async () => {
    render(<TranslationProgress />, { wrapper });

    expect(await screen.findByText("90%")).toBeInTheDocument();
    expect(screen.getByText("70%")).toBeInTheDocument();
    expect(screen.getByText("65%")).toBeInTheDocument();
  });

  it("omits languages without any translations", async () => {
    render(<TranslationProgress />, { wrapper });

    await screen.findByText("English");
    expect(screen.queryByText("Français")).not.toBeInTheDocument();
  });

  it("omits format-only locales", async () => {
    render(<TranslationProgress />, { wrapper });

    await screen.findByText("English");
    expect(screen.queryByText("English (US)")).not.toBeInTheDocument();
  });

  it("renders no flag images (issue #8523)", async () => {
    render(<TranslationProgress />, { wrapper });

    // Wait for the list to render.
    await screen.findByText("English");

    // Flags were <img> elements with an alt of "<code> flag"; none should remain.
    expect(screen.queryByAltText(/flag/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});
