import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import wrapper from "test/hookWrapper";

import PreviousNextPagination from "./PreviousNextPagination";

function renderPaging({
  totalFilteredItems = 250,
  onNextClick = () => {},
}: {
  totalFilteredItems?: number;
  onNextClick?: () => void;
}) {
  render(
    <PreviousNextPagination
      currentRange={{ startIndex: 0, endIndex: 100 }}
      hasPreviousPage={false}
      hasNextPage
      onPreviousClick={() => {}}
      onNextClick={onNextClick}
      totalFilteredItems={totalFilteredItems}
    />,
    { wrapper },
  );
}

describe("PreviousNextPagination", () => {
  it("says where this page sits in the results and moves to the next page", async () => {
    const onNextClick = jest.fn();
    renderPaging({ onNextClick });

    expect(screen.getByText("1–100 of 250")).toBeVisible();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onNextClick).toHaveBeenCalledTimes(1);
  });

  it("falls back to the page range when the total isn't known", () => {
    renderPaging({ totalFilteredItems: 0 });

    expect(screen.getByText("Results 1–100")).toBeVisible();
  });
});
