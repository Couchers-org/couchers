import { render, screen, within } from "@testing-library/react";
import { User } from "proto/api_pb";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";

import Home from "./Home";

const { t } = i18n;

const renderHome = (overrides: Partial<User.AsObject>) =>
  render(<Home user={{ ...(defaultUser as User.AsObject), ...overrides }} />, { wrapper });

// the answer shown next to a question in the lists
const answerTo = (question: string) => {
  const row = screen.getByText(question).closest("div");
  if (!row) throw new Error(`no row for ${question}`);
  return within(row).getByRole("definition");
};

describe("Home", () => {
  it("asks guests to ask about questions the host hasn't answered", () => {
    renderHome({ acceptsPets: undefined, campingOk: undefined });

    expect(answerTo(t("profile:edit_home_questions.accept_pets"))).toHaveTextContent(t("profile:info_unanswered"));
    expect(answerTo(t("profile:edit_home_questions.accept_camping"))).toHaveTextContent(t("profile:info_unanswered"));
  });

  it("shows yes and no answers, with the host's details after a yes", () => {
    renderHome({
      acceptsKids: { value: false },
      hasPets: { value: true },
      petDetails: { value: "a cat called Miso" },
    });

    expect(answerTo(t("profile:edit_home_questions.accept_kids"))).toHaveTextContent(t("global:no"));
    expect(answerTo(t("profile:home_info_headings.has_pets"))).toHaveTextContent(
      `${t("global:yes")}, a cat called Miso`,
    );
  });

  it("leaves out text sections the host hasn't written", () => {
    renderHome({
      aboutPlace: "",
      area: undefined,
      sleepingDetails: undefined,
      otherHostInfo: undefined,
      houseRules: undefined,
    });

    expect(screen.queryByText(t("profile:home_info_headings.about_home"))).not.toBeInTheDocument();
    expect(screen.queryByText(t("profile:home_info_headings.house_rules"))).not.toBeInTheDocument();
  });
});
