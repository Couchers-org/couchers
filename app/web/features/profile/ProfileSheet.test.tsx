import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ProfileLink from "components/ProfileLink/ProfileLink";
import { service } from "service";
import users from "test/fixtures/users.json";
import wrapper from "test/hookWrapper";
import { getUser } from "test/serviceMockDefaults";
import i18n from "test/i18n";
import { createMatchMedia } from "test/utils";
import { useIsNativeEmbed } from "utils/nativeLink";

import ProfileSheet from "./ProfileSheet";
import { ProfileSheetProvider, useProfileSheet } from "./ProfileSheetContext";

jest.mock("service");
jest.mock("utils/nativeLink", () => ({
  ...jest.requireActual("utils/nativeLink"),
  useIsNativeEmbed: jest.fn(),
}));

const { t } = i18n;
const [user, otherUser] = users;
const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  (service.user.getUser as jest.Mock).mockImplementation(getUser);
});

afterEach(() => {
  window.matchMedia = originalMatchMedia;
});

async function tapProfileLink({ isNativeEmbed, width }: { isNativeEmbed: boolean; width: number }) {
  (useIsNativeEmbed as jest.Mock).mockReturnValue(isNativeEmbed);
  window.matchMedia = createMatchMedia(width);
  render(
    <ProfileSheetProvider>
      <ProfileLink userId={user.userId} username={user.username} openInNewTab>
        Link to the profile
      </ProfileLink>
      <ProfileSheet />
    </ProfileSheetProvider>,
    { wrapper },
  );
  await userEvent.click(screen.getByRole("link", { name: "Link to the profile" }));
}

describe("ProfileSheet", () => {
  it("shows the profile in the native app at tablet width", async () => {
    await tapProfileLink({ isNativeEmbed: true, width: 1180 });
    expect(await screen.findByRole("heading", { name: user.name })).toBeVisible();
  });

  it("shows the profile in a narrow browser window", async () => {
    await tapProfileLink({ isNativeEmbed: false, width: 400 });
    expect(await screen.findByRole("heading", { name: user.name })).toBeVisible();
  });

  it("leaves the profile to the page on desktop web", async () => {
    await tapProfileLink({ isNativeEmbed: false, width: 1180 });
    expect(screen.queryByRole("heading", { name: user.name })).not.toBeInTheDocument();
  });

  it("returns to the about tab when another profile is opened", async () => {
    (useIsNativeEmbed as jest.Mock).mockReturnValue(true);
    window.matchMedia = createMatchMedia(1180);
    function OpenOtherProfile() {
      const { openProfileSheet } = useProfileSheet();
      return <button onClick={() => openProfileSheet(otherUser.userId)}>Open other profile</button>;
    }
    render(
      <ProfileSheetProvider>
        <ProfileLink userId={user.userId} username={user.username} openInNewTab>
          Link to the profile
        </ProfileLink>
        <OpenOtherProfile />
        <ProfileSheet />
      </ProfileSheetProvider>,
      { wrapper },
    );
    await userEvent.click(screen.getByRole("link", { name: "Link to the profile" }));
    await userEvent.click(await screen.findByRole("tab", { name: t("profile:heading.home") }));
    expect(screen.getByRole("tab", { name: t("profile:heading.home") })).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByRole("button", { name: "Open other profile", hidden: true }));

    expect(await screen.findByRole("heading", { name: otherUser.name })).toBeVisible();
    expect(screen.getByRole("tab", { name: t("profile:heading.about_me") })).toHaveAttribute("aria-selected", "true");
  });
});
