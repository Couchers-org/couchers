import { render, screen } from "@testing-library/react";
import { SearchUser } from "proto/search_pb";
import wrapper from "test/hookWrapper";

import SearchResultUserCard from "./SeachResultUserCard";

const TWO_DAYS_AGO = { seconds: Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60, nanos: 0 };

function renderCard(user: Partial<SearchUser.AsObject>) {
  render(
    <SearchResultUserCard
      onUserCardClick={() => {}}
      position={0}
      user={
        {
          userId: 1,
          username: "sophie",
          name: "Sophie",
          age: 34,
          gender: "Woman",
          city: "Berlin",
          avatarUrl: "",
          profileSnippet: "I like cooking with guests.",
          numReferences: 0,
          ...user,
        } as SearchUser.AsObject
      }
    />,
    { wrapper },
  );
}

describe("SearchResultUserCard activity line", () => {
  it("shows when they were last active and how often they reply on one line", () => {
    renderCard({ lastActive: TWO_DAYS_AGO, most: {} as SearchUser.AsObject["most"] });

    expect(screen.getByText("Active 2d ago · Usually replies")).toBeVisible();
  });

  it("says the response rate isn't known yet when there isn't enough data", () => {
    renderCard({ lastActive: TWO_DAYS_AGO, insufficientData: {} as SearchUser.AsObject["insufficientData"] });

    expect(screen.getByText("Active 2d ago · Response rate: Not sure yet")).toBeVisible();
  });

  it("shows only when they were last active when there's no response rate at all", () => {
    renderCard({ lastActive: TWO_DAYS_AGO });

    expect(screen.getByText("Active 2d ago")).toBeVisible();
  });

  it("shows only the reply rate when last active is unknown", () => {
    renderCard({ low: {} as SearchUser.AsObject["low"] });

    expect(screen.getByText("Rarely replies")).toBeVisible();
    expect(screen.queryByText(/Active/)).not.toBeInTheDocument();
  });
});
