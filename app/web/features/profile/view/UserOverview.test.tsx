import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Empty } from "google-protobuf/google/protobuf/empty_pb";
import { HostingStatus, MeetupStatus, SleepingArrangement, User } from "proto/api_pb";
import { service } from "service";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { addDefaultUser } from "test/utils";

import { hostingStatusLabels, meetupStatusLabels } from "../constants";
import { ProfileUserProvider } from "../hooks/useProfileUser";
import UserOverview from "./UserOverview";

const { t } = i18n;

const mockLogEvent = jest.fn();
jest.mock("features/analytics/hooks", () => ({
  useLogEvent: () => mockLogEvent,
}));

describe("UserOverview", () => {
  beforeEach(() => {
    addDefaultUser();
  });

  describe("when user is loaded and provided via context", () => {
    it("should display the user name", () => {
      render(
        <ProfileUserProvider user={defaultUser}>
          <UserOverview showHostAndMeetAvailability={false} />
        </ProfileUserProvider>,
        { wrapper },
      );
      expect(screen.getByText(defaultUser.name)).toBeInTheDocument();
    });

    it("should display the user username with a leading @", () => {
      render(
        <ProfileUserProvider user={defaultUser}>
          <UserOverview showHostAndMeetAvailability={false} />
        </ProfileUserProvider>,
        { wrapper },
      );
      expect(screen.getByText(`@${defaultUser.username}`)).toBeInTheDocument();
    });

    it("links the username to the profile and copies the link from the icon", async () => {
      const writeText = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
      render(
        <ProfileUserProvider user={defaultUser}>
          <UserOverview showHostAndMeetAvailability={false} />
        </ProfileUserProvider>,
        { wrapper },
      );

      expect(screen.getByRole("link", { name: `@${defaultUser.username}` })).toHaveAttribute(
        "href",
        `/user/${defaultUser.username}`,
      );

      await userEvent.click(screen.getByRole("button", { name: t("profile:copy_profile_link.button_a11y") }));

      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/user/${defaultUser.username}`);
      expect(mockLogEvent).toHaveBeenCalledWith("profile.link_copied", {
        user_id: defaultUser.userId,
        is_own_profile: false,
        succeeded: true,
      });
      expect(await screen.findByRole("tooltip")).toHaveTextContent(t("global:copy_button.copied_message"));
    });

    it("should display the user location", () => {
      render(
        <ProfileUserProvider user={defaultUser}>
          <UserOverview showHostAndMeetAvailability={false} />
        </ProfileUserProvider>,
        { wrapper },
      );
      expect(screen.getByText(defaultUser.city)).toBeInTheDocument();
    });

    describe("stat boxes", () => {
      it("links the references count to the References tab", () => {
        render(
          <ProfileUserProvider user={{ ...defaultUser, numReferences: 23 }}>
            <UserOverview showHostAndMeetAvailability={false} />
          </ProfileUserProvider>,
          { wrapper },
        );
        expect(screen.getByRole("link", { name: "23" })).toHaveAttribute(
          "href",
          `/user/${defaultUser.username}/references`,
        );
      });

      it("shows when the user joined", () => {
        render(
          <ProfileUserProvider user={defaultUser}>
            <UserOverview showHostAndMeetAvailability={false} />
          </ProfileUserProvider>,
          { wrapper },
        );
        expect(screen.getByText(t("profile:heading.joined"))).toBeVisible();
        expect(screen.getByText("Oct 2020")).toBeVisible();
      });

      it("shows Unknown when last active isn't known", () => {
        render(
          <ProfileUserProvider user={{ ...defaultUser, lastActive: undefined }}>
            <UserOverview showHostAndMeetAvailability={false} />
          </ProfileUserProvider>,
          { wrapper },
        );
        expect(screen.getByText(t("profile:last_active_false"))).toBeVisible();
      });
    });

    describe("hosting and meeting status", () => {
      const expectedLabelHosting = hostingStatusLabels(t)[defaultUser.hostingStatus as HostingStatus];
      const expectedLabelMeeting = meetupStatusLabels(t)[defaultUser.meetupStatus as MeetupStatus];

      it("should display the hosting and meeting status when showHostAndMeetAvailability is true", () => {
        render(
          <ProfileUserProvider user={defaultUser}>
            <UserOverview showHostAndMeetAvailability />
          </ProfileUserProvider>,
          { wrapper },
        );
        expect(screen.getByText(expectedLabelHosting)).toBeInTheDocument();
        expect(screen.getByText(expectedLabelMeeting)).toBeInTheDocument();
      });

      it("should not display the hosting and meeting status when showHostAndMeetAvailability is false", () => {
        render(
          <ProfileUserProvider user={defaultUser}>
            <UserOverview showHostAndMeetAvailability={false} />
          </ProfileUserProvider>,
          { wrapper },
        );
        expect(screen.queryByText(expectedLabelHosting)).not.toBeInTheDocument();
        expect(screen.queryByText(expectedLabelMeeting)).not.toBeInTheDocument();
      });
    });

    it("should display the community and verification scores when the feature flag is enabled", () => {
      const previousEnvValueVerificationEnabled = process.env.NEXT_PUBLIC_IS_VERIFICATION_ENABLED;
      process.env.NEXT_PUBLIC_IS_VERIFICATION_ENABLED = "true";
      const previousEnvValuePostBetaEnabled = process.env.NEXT_PUBLIC_IS_POST_BETA_ENABLED;
      process.env.NEXT_PUBLIC_IS_POST_BETA_ENABLED = "true";

      const expectedLabelCommunity = t("global:community_standing");
      const expectedLabelVerification = t("global:verification_score");

      render(
        <ProfileUserProvider user={defaultUser}>
          <UserOverview showHostAndMeetAvailability={false} />
        </ProfileUserProvider>,
        { wrapper },
      );
      expect(screen.getByText(expectedLabelCommunity)).toBeInTheDocument();
      expect(screen.getByText(expectedLabelVerification)).toBeInTheDocument();

      process.env.NEXT_PUBLIC_IS_VERIFICATION_ENABLED = previousEnvValueVerificationEnabled;
      process.env.NEXT_PUBLIC_IS_POST_BETA_ENABLED = previousEnvValuePostBetaEnabled;
    });

    it("should render the action buttons", () => {
      render(
        <ProfileUserProvider user={defaultUser}>
          <UserOverview
            showHostAndMeetAvailability={false}
            actions={
              <>
                <button>Edit profile</button>
              </>
            }
          />
        </ProfileUserProvider>,
        { wrapper },
      );
      expect(screen.getByText("Edit profile")).toBeInTheDocument();
    });

    it("should not show badge when no strong verification", () => {
      render(
        <ProfileUserProvider user={{ ...defaultUser, hasStrongVerification: false }}>
          <UserOverview showHostAndMeetAvailability={false} />
        </ProfileUserProvider>,
        { wrapper },
      );

      const verificationBadge = screen.queryByTestId("error-icon");
      expect(verificationBadge).toBeNull();
    });

    it("should show badge when user has strong verification", () => {
      render(
        <ProfileUserProvider user={{ ...defaultUser, hasStrongVerification: true }}>
          <UserOverview showHostAndMeetAvailability={false} />
        </ProfileUserProvider>,
        { wrapper },
      );
      expect(screen.getByTestId("strong-verification-id")).toBeInTheDocument();
    });
  });
});

describe("UserOverview header summary lines", () => {
  beforeEach(() => {
    addDefaultUser();
  });

  const renderWith = (overrides: Partial<User.AsObject>) =>
    render(
      <ProfileUserProvider user={{ ...(defaultUser as User.AsObject), ...overrides }}>
        <UserOverview showHostAndMeetAvailability />
      </ProfileUserProvider>,
      { wrapper },
    );

  it("sums up the home for someone who can host", () => {
    renderWith({
      hostingStatus: HostingStatus.HOSTING_STATUS_CAN_HOST,
      sleepingArrangement: SleepingArrangement.SLEEPING_ARRANGEMENT_PRIVATE,
      maxGuests: { value: 2 },
      lastMinute: { value: true },
    });

    expect(
      screen.getByText(
        [
          t("profile:sleeping_arrangement.private_short"),
          t("profile:home_summary_guests", { count: 2 }),
          t("profile:home_info_headings.last_minute"),
        ].join(" · "),
      ),
    ).toBeVisible();
  });

  it("leaves out the home line for someone who can't host", () => {
    renderWith({
      hostingStatus: HostingStatus.HOSTING_STATUS_CANT_HOST,
      sleepingArrangement: SleepingArrangement.SLEEPING_ARRANGEMENT_PRIVATE,
      maxGuests: { value: 2 },
    });

    expect(
      screen.queryByText(t("profile:home_summary_guests", { count: 2 }), { exact: false }),
    ).not.toBeInTheDocument();
  });

  it("says how quickly they reply in one sentence", () => {
    renderWith({
      insufficientData: undefined,
      low: undefined,
      some: undefined,
      almostAll: undefined,
      most: { responseTimeP33: { seconds: 7200, nanos: 0 }, responseTimeP66: { seconds: 86400, nanos: 0 } },
    });

    expect(screen.getByText(/^Usually replies in /)).toBeVisible();
  });
});

describe("UserOverview own statuses", () => {
  const updateStatusMock = service.user.updateHostingAndMeetupStatus as jest.Mock;

  beforeEach(() => {
    addDefaultUser();
    updateStatusMock.mockResolvedValue(new Empty());
  });

  const renderOverview = (isOwnProfile: boolean) =>
    render(
      <ProfileUserProvider
        user={{
          ...(defaultUser as User.AsObject),
          hostingStatus: HostingStatus.HOSTING_STATUS_CAN_HOST,
          meetupStatus: MeetupStatus.MEETUP_STATUS_WANTS_TO_MEETUP,
        }}
      >
        <UserOverview showHostAndMeetAvailability isOwnProfile={isOwnProfile} />
      </ProfileUserProvider>,
      { wrapper },
    );

  it("lets you change your hosting status from the panel", async () => {
    const user = userEvent.setup();
    renderOverview(true);

    await user.click(screen.getByRole("button", { name: new RegExp(t("global:edit")) }));
    await user.click(await screen.findByRole("radio", { name: t("global:hosting_status.cant_host") }));

    expect(updateStatusMock).toHaveBeenCalledWith({ hostingStatus: HostingStatus.HOSTING_STATUS_CANT_HOST });
  });

  it("lets you change your meetup status from the panel", async () => {
    const user = userEvent.setup();
    renderOverview(true);

    await user.click(screen.getByRole("button", { name: new RegExp(t("global:edit")) }));
    await user.click(await screen.findByRole("radio", { name: t("global:meetup_status.open_to_meetup") }));

    expect(updateStatusMock).toHaveBeenCalledWith({ meetupStatus: MeetupStatus.MEETUP_STATUS_OPEN_TO_MEETUP });
  });

  it("only shows someone else's statuses, without a way to change them", () => {
    renderOverview(false);

    expect(screen.getByText(t("global:hosting_status.can_host"))).toBeVisible();
    expect(screen.queryByRole("button", { name: new RegExp(t("global:edit")) })).not.toBeInTheDocument();
  });
});
