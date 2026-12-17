import { render, screen } from "@testing-library/react";
import mockRouter from "next-router-mock";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";

import EventCreatedMerchNote from "./EventCreatedMerchNote";

const { t } = i18n;

describe("EventCreatedMerchNote", () => {
  it("shows once after creation and removes the flag from the url", async () => {
    mockRouter.setCurrentUrl("/events/1/test?created=true");
    render(<EventCreatedMerchNote />, { wrapper });

    expect(await screen.findByText(t("communities:event_created_merch_note.title"))).toBeVisible();
    expect(mockRouter.query.created).toBeUndefined();
    expect(screen.getByText(t("communities:event_created_merch_note.title"))).toBeVisible();
  });

  it("stays hidden without the flag", () => {
    mockRouter.setCurrentUrl("/events/1/test");
    render(<EventCreatedMerchNote />, { wrapper });

    expect(screen.queryByText(t("communities:event_created_merch_note.title"))).not.toBeInTheDocument();
  });
});
