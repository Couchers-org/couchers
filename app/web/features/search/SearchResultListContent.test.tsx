import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HostingStatus } from "proto/api_pb";
import { SearchUser } from "proto/search_pb";
import { BERLIN_BBOX } from "test/fixtures/searchAreas";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { createMatchMedia } from "test/utils";

import SearchResultListContent from "./SearchResultListContent";
import { MapSearchProvider } from "./state/mapSearchContext";
import { MapViews } from "./utils/constants";

jest.mock("./SeachResultUserCard", () => ({
  __esModule: true,
  default: () => null,
}));

const { t } = i18n;

const HOSTS_ONLY = [HostingStatus.HOSTING_STATUS_CAN_HOST, HostingStatus.HOSTING_STATUS_MAYBE];

const someUsers = (n: number) => Array.from({ length: n }, (_, i) => ({ userId: i + 1 }) as SearchUser.AsObject);

function renderResults({
  totalFilteredItems,
  totalUnfilteredItems,
  users = someUsers(3),
  locationName = "Berlin",
  keyword,
  hostingStatus,
  onOpenFilters = () => {},
  onSetMapView = () => {},
  mapView = MapViews.MAP_AND_LIST,
}: {
  totalFilteredItems: number;
  totalUnfilteredItems: number;
  users?: SearchUser.AsObject[];
  locationName?: string;
  keyword?: string;
  hostingStatus?: HostingStatus[];
  onOpenFilters?: () => void;
  onSetMapView?: (view: MapViews) => void;
  mapView?: MapViews;
}) {
  render(
    <MapSearchProvider
      initialBbox={BERLIN_BBOX}
      initialLocationName={locationName}
      initialFilters={{ ...(hostingStatus && { hostingStatus }), ...(keyword && { query: keyword }) }}
    >
      <SearchResultListContent
        error={null}
        mapView={mapView}
        currentRange={{ startIndex: 0, endIndex: 3 }}
        onOpenFilters={onOpenFilters}
        onSetMapView={onSetMapView}
        onUserCardClick={() => {}}
        showAlert={false}
        totalFilteredItems={totalFilteredItems}
        totalUnfilteredItems={totalUnfilteredItems}
        users={users}
      />
    </MapSearchProvider>,
    { wrapper },
  );
}

describe("SearchResultListContent results line", () => {
  it("says hosts when only hosts are shown, with everyone in the area underneath", () => {
    renderResults({ totalFilteredItems: 250, totalUnfilteredItems: 1450, hostingStatus: HOSTS_ONLY });

    expect(screen.getByRole("heading", { name: "250 hosts in Berlin" })).toBeVisible();
    expect(screen.getByText("of 1,450 members in this area")).toBeVisible();
    // the area total replaces the page position
    expect(screen.queryByText(/Results/)).not.toBeInTheDocument();
  });

  it("names the active filters and opens them", async () => {
    const onOpenFilters = jest.fn();
    renderResults({
      totalFilteredItems: 250,
      totalUnfilteredItems: 1450,
      hostingStatus: HOSTS_ONLY,
      onOpenFilters,
    });

    await userEvent.click(screen.getByRole("button", { name: "1 filter" }));

    expect(onOpenFilters).toHaveBeenCalled();
  });

  it("doesn't mention filters when none are on", () => {
    renderResults({ totalFilteredItems: 5090, totalUnfilteredItems: 5090 });

    expect(screen.queryByRole("button", { name: /filter/ })).not.toBeInTheDocument();
  });

  it("says members when everyone can show", () => {
    renderResults({ totalFilteredItems: 1240, totalUnfilteredItems: 5090 });

    expect(screen.getByRole("heading", { name: "1,240 members in Berlin" })).toBeVisible();
    expect(screen.getByText("of 5,090 members in this area")).toBeVisible();
  });

  it("leaves out the area total when the filters hide nobody", () => {
    renderResults({ totalFilteredItems: 5090, totalUnfilteredItems: 5090 });

    expect(screen.getByRole("heading", { name: "5,090 members in Berlin" })).toBeVisible();
    expect(screen.queryByText(/of 5,090/)).not.toBeInTheDocument();
  });

  it("says 'this area' when the area isn't a searched place", () => {
    renderResults({ totalFilteredItems: 1240, totalUnfilteredItems: 5090, locationName: "" });

    expect(screen.getByRole("heading", { name: "1,240 members in this area" })).toBeVisible();
  });

  it("leaves out the area total when it isn't known", () => {
    renderResults({ totalFilteredItems: 3, totalUnfilteredItems: 0 });

    expect(screen.getByRole("heading", { name: "3 members in Berlin" })).toBeVisible();
    expect(screen.queryByText(/in this area/)).not.toBeInTheDocument();
  });

  it("describes keyword results like any others, naming the keyword on the grey line", () => {
    renderResults({ totalFilteredItems: 12, totalUnfilteredItems: 0, keyword: "climbing" });

    expect(screen.getByRole("heading", { name: "12 members in Berlin" })).toBeVisible();
    expect(screen.getByRole("button", { name: "1 filter" })).toBeVisible();
    expect(
      screen.getByText(
        (_, element) => element?.tagName === "P" && element.textContent === "matching “climbing”·1 filter",
      ),
    ).toBeVisible();
  });

  it("still says hosts when a keyword is combined with the hosts filter", () => {
    renderResults({ totalFilteredItems: 2, totalUnfilteredItems: 0, keyword: "andy", hostingStatus: HOSTS_ONLY });

    expect(screen.getByRole("heading", { name: "2 hosts in Berlin" })).toBeVisible();
    expect(screen.getByText("matching “andy”")).toBeVisible();
  });

  it("names the keyword when nothing matches, so a typo is easy to spot", () => {
    renderResults({ totalFilteredItems: 0, totalUnfilteredItems: 0, users: [], keyword: "vegna" });

    expect(screen.getByRole("heading", { name: "No members match your filters" })).toBeVisible();
    expect(screen.getByText("matching “vegna”")).toBeVisible();
    // the keyword is a filter, so it can be changed from here
    expect(screen.getByRole("button", { name: "1 filter" })).toBeVisible();
  });

  it("points out the area's members when the filters match nobody", () => {
    renderResults({ totalFilteredItems: 0, totalUnfilteredItems: 5090, users: [], hostingStatus: HOSTS_ONLY });

    expect(screen.getByRole("heading", { name: "No hosts match your filters" })).toBeVisible();
    expect(screen.getByText("5,090 members are in Berlin")).toBeVisible();
  });

  it("keeps the generic message when nothing matches and the area total isn't known", () => {
    renderResults({ totalFilteredItems: 0, totalUnfilteredItems: 0, users: [] });

    expect(screen.getByRole("heading", { name: t("search:search_result.no_user_result_message") })).toBeVisible();
  });

  it("shows the page position when the area total isn't known", () => {
    renderResults({ totalFilteredItems: 3, totalUnfilteredItems: 0 });

    expect(screen.getByText("Results 1–3")).toBeVisible();
  });

  it("leaves out the page position when nothing matches", () => {
    renderResults({ totalFilteredItems: 0, totalUnfilteredItems: 5090, users: [] });

    expect(screen.queryByText(/Results/)).not.toBeInTheDocument();
  });
});

describe("SearchResultListContent map and list toggle on mobile", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.matchMedia = createMatchMedia(375);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("switches from the map to the list with one button", async () => {
    const onSetMapView = jest.fn();
    renderResults({ totalFilteredItems: 3, totalUnfilteredItems: 0, onSetMapView });

    expect(screen.queryByRole("button", { name: t("search:views.map_and_list") })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: t("search:views.list") }));

    expect(onSetMapView).toHaveBeenCalledWith(MapViews.LIST_ONLY);
  });

  it("switches back to the map from the list", async () => {
    const onSetMapView = jest.fn();
    renderResults({ totalFilteredItems: 3, totalUnfilteredItems: 0, onSetMapView, mapView: MapViews.LIST_ONLY });

    await userEvent.click(screen.getByRole("button", { name: t("search:views.map_and_list") }));

    expect(onSetMapView).toHaveBeenCalledWith(MapViews.MAP_AND_LIST);
  });
});
