import { placeLabels } from "./Slides";

describe("placeLabels", () => {
  it("keeps labels off the route line", () => {
    // the route goes straight up from Lisbon, so Lisbon's label can't go above its dot
    const [lisbon] = placeLabels([
      { city: "Lisbon", x: 50, y: 50 },
      { city: "Madrid", x: 50, y: 10 },
    ]);
    expect(lisbon?.y).toBeGreaterThan(50);
  });

  it("tries the side when above and below are taken", () => {
    // a vertical route through the middle: above and below the middle dot are both on the line
    const labels = placeLabels([
      { city: "Lisbon", x: 50, y: 60 },
      { city: "Madrid", x: 50, y: 35 },
      { city: "Lyon", x: 50, y: 10 },
    ]);
    expect(labels[1]?.anchor).not.toBe("middle");
  });

  it("labels each city once and keeps labels inside the map", () => {
    const labels = placeLabels([
      { city: "Lisbon", x: 30, y: 40 },
      { city: "Madrid", x: 70, y: 30 },
      { city: "Lisbon", x: 30, y: 40 },
    ]);
    expect(labels[2]).toBeUndefined();
    labels.forEach((label) => {
      if (label) expect(label.x).toBeGreaterThanOrEqual(0);
    });
  });
});
