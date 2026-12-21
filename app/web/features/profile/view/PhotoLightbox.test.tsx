import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import galleryFixtures from "test/fixtures/gallery.json";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";

import PhotoLightbox from "./PhotoLightbox";

const { t } = i18n;

const PHOTOS = galleryFixtures.galleries[0].photosList;

const counter = (current: number) => t("profile:gallery.photo_count", { current, total: PHOTOS.length });

describe("PhotoLightbox", () => {
  it("restarts at the initial index each time it is reopened", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<PhotoLightbox photos={PHOTOS} initialIndex={1} open onClose={jest.fn()} />, {
      wrapper,
    });
    expect(screen.getByText(counter(2))).toBeVisible();

    await user.click(screen.getByRole("button", { name: t("profile:gallery.next_photo") }));
    expect(screen.getByText(counter(3))).toBeVisible();

    rerender(<PhotoLightbox photos={PHOTOS} initialIndex={1} open={false} onClose={jest.fn()} />);
    rerender(<PhotoLightbox photos={PHOTOS} initialIndex={1} open onClose={jest.fn()} />);

    expect(screen.getByText(counter(2))).toBeVisible();
  });

  it("follows a changed initial index", () => {
    const { rerender } = render(<PhotoLightbox photos={PHOTOS} initialIndex={0} open onClose={jest.fn()} />, {
      wrapper,
    });
    expect(screen.getByText(counter(1))).toBeVisible();

    rerender(<PhotoLightbox photos={PHOTOS} initialIndex={2} open onClose={jest.fn()} />);

    expect(screen.getByText(counter(3))).toBeVisible();
  });
});
