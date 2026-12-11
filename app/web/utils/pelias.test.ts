import { LngLat } from "maplibre-gl";
import {
  HttpError,
  makePeliasTestFeature,
  mockPeliasAutocomplete,
  mockPeliasPlace,
  mockPeliasReverse,
  server,
} from "test/restMock";

import {
  autocomplete,
  capPreciseLayers,
  dedupeBySimplifiedName,
  geocodeResultFromPelias,
  labelHasRegionAbbrev,
  PeliasError,
  PeliasFeature,
  reorderPreferCity,
  reverse,
  simplifyPeliasDisplayName,
} from "./pelias";

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe("simplifyPeliasDisplayName", () => {
  it("builds locality, region, country", () => {
    const { properties } = makePeliasTestFeature({
      properties: { name: "Paris", locality: "Paris", region: "Île-de-France", country: "France" },
    });
    expect(simplifyPeliasDisplayName(properties)).toBe("Paris, Île-de-France, France");
  });

  it("falls back to the matched name when there is no locality", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "venue",
            name: "Stonehenge",
            locality: undefined,
            localadmin: undefined,
            region: "England",
            country: "United Kingdom",
          },
        }).properties,
      ),
    ).toBe("Stonehenge, England, United Kingdom");
  });

  it("uses matched name for macrocounty even when hierarchy has a nested locality", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "macrocounty",
            name: "Arrondissement de Lorient",
            locality: "Brandérion",
            localadmin: "Brandérion",
            macrocounty: "Lorient",
            region: "Morbihan",
            country: "France",
          },
        }).properties,
      ),
    ).toBe("Arrondissement de Lorient, Morbihan, France");
  });

  it("keeps the venue name and its containing city", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "venue",
            name: "Wall Street",
            locality: "New York",
            region: "New York",
            country: "United States",
          },
        }).properties,
      ),
    ).toBe("Wall Street, New York, United States");
  });

  it("keeps an address name and its containing city", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "address",
            name: "8 Place de l'Hôtel de Ville",
            locality: "Paris",
            region: "Île-de-France",
            country: "France",
          },
        }).properties,
      ),
    ).toBe("8 Place de l'Hôtel de Ville, Paris, France");
  });

  it("keeps a neighbourhood name, not its city", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "neighbourhood",
            name: "Wall Street",
            locality: "Huntsville",
            region: "Alabama",
            country: "United States",
          },
        }).properties,
      ),
    ).toBe("Wall Street, Huntsville, United States");
  });

  it("names the containing city for a precise hit, not the département", () => {
    // Pelias maps the French département onto `region` and the région onto
    // `macroregion`, so without the locality this read "Rue Foch, Hérault, France".
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "street",
            name: "Rue Foch",
            locality: "Montpellier",
            localadmin: "Montpellier",
            county: "Montpellier",
            region: "Hérault",
            macroregion: "Occitanie",
            country: "France",
          },
        }).properties,
      ),
    ).toBe("Rue Foch, Montpellier, France");
  });

  it("keeps the region for a city hit, which is not inside another city", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "locality",
            name: "Montpellier",
            locality: "Montpellier",
            region: "Hérault",
            macroregion: "Occitanie",
            country: "France",
          },
        }).properties,
      ),
    ).toBe("Montpellier, Hérault, France");
  });

  it("keeps the matched venue name", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "venue",
            name: "Wall Street",
            locality: "New York",
            region: "New York",
            country: "United States",
          },
        }).properties,
      ),
    ).toBe("Wall Street, New York, United States");
  });

  it("collapses a venue name to its containing city when collapseToCity is set", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "venue",
            name: "Wall Street",
            locality: "New York",
            region: "New York",
            country: "United States",
          },
        }).properties,
        true,
      ),
    ).toBe("New York, United States");
  });

  it("gives a collapsed label the same region_a a city hit would get", () => {
    // The privacy path must not produce a second spelling of the same city.
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "venue",
            label: "Radisson Hotel New York Wall Street, New York, NY, USA",
            name: "Radisson Hotel New York Wall Street",
            locality: "New York",
            region: "New York",
            region_a: "NY",
            country: "United States",
          },
        }).properties,
        true,
      ),
    ).toBe("New York, NY, United States");
  });

  it("collapses an address name to its containing city when collapseToCity is set", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "address",
            name: "8 Place de l'Hôtel de Ville",
            locality: "Paris",
            region: "Île-de-France",
            country: "France",
          },
        }).properties,
        true,
      ),
    ).toBe("Paris, Île-de-France, France");
  });

  it("falls back to the matched name under collapseToCity when there is no locality", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "venue",
            name: "Stonehenge",
            locality: undefined,
            localadmin: undefined,
            region: "England",
            country: "United Kingdom",
          },
        }).properties,
        true,
      ),
    ).toBe("Stonehenge, England, United Kingdom");
  });

  it("keeps the matched name for coarse admin layers even when collapseToCity is set", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "macrocounty",
            name: "Arrondissement de Lorient",
            locality: "Brandérion",
            localadmin: "Brandérion",
            macrocounty: "Lorient",
            region: "Morbihan",
            country: "France",
          },
        }).properties,
        true,
      ),
    ).toBe("Arrondissement de Lorient, Morbihan, France");
  });

  it("drops duplicate adjacent parts (region feature named after its region)", () => {
    expect(
      simplifyPeliasDisplayName(
        makePeliasTestFeature({
          properties: {
            layer: "region",
            name: "Île-de-France",
            locality: undefined,
            region: "Île-de-France",
            country: "France",
          },
        }).properties,
      ),
    ).toBe("Île-de-France, France");
  });

  it("uses region_a for a city the provider itself disambiguates", () => {
    const city = makePeliasTestFeature({
      properties: {
        gid: "whosonfirst:locality:85977539",
        layer: "locality",
        label: "New York, NY, USA",
        name: "New York",
        locality: "New York",
        region: "New York",
        region_a: "NY",
        country: "United States",
      },
    }).properties;

    expect(simplifyPeliasDisplayName(city)).toBe("New York, NY, United States");
  });

  it("labels a city the same way no matter what else the query returned", () => {
    // Searching "New York" surfaces the state alongside the city; "New York
    // City" does not. The city's label must not depend on that.
    const city = makePeliasTestFeature({
      properties: {
        gid: "whosonfirst:locality:85977539",
        layer: "locality",
        label: "New York, NY, USA",
        name: "New York",
        locality: "New York",
        region: "New York",
        region_a: "NY",
        country: "United States",
      },
    }).properties;
    const state = makePeliasTestFeature({
      properties: {
        gid: "whosonfirst:region:85688543",
        layer: "region",
        label: "New York, USA",
        name: "New York",
        locality: undefined,
        region: "New York",
        region_a: "NY",
        country: "United States",
      },
    }).properties;

    const withState = [city, state].map((p) => simplifyPeliasDisplayName(p));
    const withoutState = [city].map((p) => simplifyPeliasDisplayName(p));

    expect(withState).toEqual(["New York, NY, United States", "New York, United States"]);
    expect(withoutState).toEqual(["New York, NY, United States"]);
  });

  it("does not abbreviate the region hit itself", () => {
    const state = makePeliasTestFeature({
      properties: {
        gid: "whosonfirst:region:85688543",
        layer: "region",
        label: "New York, USA",
        name: "New York",
        locality: undefined,
        region: "New York",
        region_a: "NY",
        country: "United States",
      },
    }).properties;

    expect(simplifyPeliasDisplayName(state)).toBe("New York, United States");
  });

  it("leaves a city coextensive with its region unabbreviated (Madrid, Paris)", () => {
    // The provider's own label omits region_a for these — the region is the
    // city, so there is nothing to disambiguate from.
    const madrid = makePeliasTestFeature({
      properties: {
        layer: "locality",
        label: "Madrid, Spain",
        name: "Madrid",
        locality: "Madrid",
        region: "Madrid",
        region_a: "MD",
        country: "Spain",
      },
    }).properties;
    const paris = makePeliasTestFeature({
      properties: {
        layer: "locality",
        label: "Paris, France",
        name: "Paris",
        locality: "Paris",
        region: "Paris",
        region_a: "VP",
        country: "France",
      },
    }).properties;

    expect(simplifyPeliasDisplayName(madrid)).toBe("Madrid, Spain");
    expect(simplifyPeliasDisplayName(paris)).toBe("Paris, France");
  });

  it("keeps both the city and region_a for a precise hit, to tell Springfields apart", () => {
    const intersection = makePeliasTestFeature({
      properties: {
        layer: "intersection",
        label: "Main Street & Springfield Road, Reily Township, OH, USA",
        name: "Main Street & Springfield Road",
        locality: undefined,
        localadmin: "Reily Township",
        region: "Ohio",
        region_a: "OH",
        country: "United States",
      },
    }).properties;

    expect(simplifyPeliasDisplayName(intersection)).toBe(
      "Main Street & Springfield Road, Reily Township, OH, United States",
    );
  });

  it("does not add a region to a precise hit the provider labels without one", () => {
    // French départements are noise in an address, and Pelias's label omits
    // them — so no country allowlist is needed to keep them out.
    const street = makePeliasTestFeature({
      properties: {
        layer: "street",
        label: "Rue Foch, Montpellier, France",
        name: "Rue Foch",
        locality: "Montpellier",
        region: "Hérault",
        region_a: "HE",
        country: "France",
      },
    }).properties;

    expect(simplifyPeliasDisplayName(street)).toBe("Rue Foch, Montpellier, France");
  });

  it("tells Berlin from Berlingerode, which no per-country rule could", () => {
    const berlin = makePeliasTestFeature({
      properties: {
        layer: "venue",
        label: "Berlin, Hauptstraße/Berliner Straße, Berlin, Germany",
        name: "Hauptstraße/Berliner Straße",
        locality: "Berlin",
        region: "Berlin",
        region_a: "BE",
        country: "Germany",
      },
    }).properties;
    const berlingerode = makePeliasTestFeature({
      properties: {
        layer: "venue",
        label: "Berlingerode Hauptstraße, Berlingerode, TH, Germany",
        name: "Berlingerode Hauptstraße",
        locality: "Berlingerode",
        region: "Thuringia",
        region_a: "TH",
        country: "Germany",
      },
    }).properties;

    expect(simplifyPeliasDisplayName(berlin)).toBe("Hauptstraße/Berliner Straße, Berlin, Germany");
    expect(simplifyPeliasDisplayName(berlingerode)).toBe("Berlingerode Hauptstraße, Berlingerode, TH, Germany");
  });

  it("does not repeat a full region name next to the city", () => {
    const airport = makePeliasTestFeature({
      properties: {
        layer: "venue",
        label: "Aéroport de Montpellier - Méditerranée, Mauguio, France",
        name: "Aéroport de Montpellier - Méditerranée",
        locality: "Mauguio",
        region: "Hérault",
        country: "France",
      },
    }).properties;

    expect(simplifyPeliasDisplayName(airport)).toBe("Aéroport de Montpellier - Méditerranée, Mauguio, France");
  });
});

describe("labelHasRegionAbbrev", () => {
  it("detects region_a as a label component", () => {
    const withAbbrev = makePeliasTestFeature({
      properties: { label: "New York, NY, USA", region_a: "NY" },
    }).properties;
    const withoutAbbrev = makePeliasTestFeature({
      properties: { label: "Madrid, Spain", region_a: "MD" },
    }).properties;

    expect(labelHasRegionAbbrev(withAbbrev)).toBe(true);
    expect(labelHasRegionAbbrev(withoutAbbrev)).toBe(false);
  });

  it("does not match region_a inside a longer component", () => {
    const properties = makePeliasTestFeature({
      properties: { label: "Nice, Alpes-Maritimes, France", region_a: "AM" },
    }).properties;

    expect(labelHasRegionAbbrev(properties)).toBe(false);
  });

  it("is false when the feature has no region_a", () => {
    expect(labelHasRegionAbbrev(makePeliasTestFeature({ properties: { label: "Singapore" } }).properties)).toBe(false);
  });
});

describe("reorderPreferCity", () => {
  it("promotes the first locality over a leading macrocounty", () => {
    const macrocounty = makePeliasTestFeature({
      properties: {
        gid: "geonames:macrocounty:1",
        layer: "macrocounty",
        name: "Arrondissement de Lorient",
        locality: "Brandérion",
      },
    });
    const locality = makePeliasTestFeature({
      properties: {
        gid: "whosonfirst:locality:2",
        layer: "locality",
        name: "Lorient",
        locality: "Lorient",
      },
    });

    const reordered = reorderPreferCity([macrocounty, locality]);
    expect(reordered.map((f) => f.properties.gid)).toEqual(["whosonfirst:locality:2", "geonames:macrocounty:1"]);
  });

  it("promotes the first venue over a leading neighbourhood", () => {
    const neighbourhood = makePeliasTestFeature({
      properties: {
        gid: "whosonfirst:neighbourhood:1",
        layer: "neighbourhood",
        name: "Wall Street",
        locality: "Huntsville",
      },
    });
    const venue = makePeliasTestFeature({
      properties: {
        gid: "openstreetmap:venue:2",
        layer: "venue",
        name: "Wall Street",
        locality: "New York",
      },
    });

    const reordered = reorderPreferCity([neighbourhood, venue]);
    expect(reordered.map((f) => f.properties.gid)).toEqual(["openstreetmap:venue:2", "whosonfirst:neighbourhood:1"]);
  });

  it("leaves order unchanged when the preferred hit is already first", () => {
    const locality = makePeliasTestFeature({
      properties: { gid: "a", layer: "locality", name: "Paris" },
    });
    const neighbourhood = makePeliasTestFeature({
      properties: { gid: "b", layer: "neighbourhood", name: "Le Marais" },
    });

    expect(reorderPreferCity([locality, neighbourhood])).toEqual([locality, neighbourhood]);
  });

  it("leaves order unchanged when nothing preferred follows a neighbourhood", () => {
    const neighbourhood = makePeliasTestFeature({
      properties: { gid: "a", layer: "neighbourhood", name: "Wall Street" },
    });
    const other = makePeliasTestFeature({
      properties: { gid: "b", layer: "county", name: "Somewhere" },
    });

    expect(reorderPreferCity([neighbourhood, other])).toEqual([neighbourhood, other]);
  });
});

describe("capPreciseLayers", () => {
  const venue = (gid: string, locality: string) =>
    makePeliasTestFeature({ properties: { gid, layer: "venue", name: "Taj Mahal", locality } });

  it("keeps only the first two precise hits", () => {
    const features = [
      venue("a", "Agra"),
      venue("b", "Aachen"),
      venue("c", "Graz"),
      venue("d", "Valencia"),
      venue("e", "Salzburg"),
    ];

    expect(capPreciseLayers(features).map((f) => f.properties.gid)).toEqual(["a", "b"]);
  });

  it("counts addresses, streets and intersections against the same cap", () => {
    const features = [
      makePeliasTestFeature({ properties: { gid: "street", layer: "street", name: "Calle Taj Mahal" } }),
      makePeliasTestFeature({
        properties: { gid: "intersection", layer: "intersection", name: "Calle Taj Mahal & Torre Eiffel" },
      }),
      makePeliasTestFeature({ properties: { gid: "address", layer: "address", name: "1 Calle Taj Mahal" } }),
      venue("venue", "Agra"),
    ];

    expect(capPreciseLayers(features).map((f) => f.properties.gid)).toEqual(["street", "intersection"]);
  });

  it("never drops coarse results, however many there are", () => {
    const features = [
      makePeliasTestFeature({ properties: { gid: "l1", layer: "locality", name: "Springfield" } }),
      makePeliasTestFeature({ properties: { gid: "l2", layer: "locality", name: "Springfield" } }),
      makePeliasTestFeature({ properties: { gid: "la", layer: "localadmin", name: "Springfield Township" } }),
      makePeliasTestFeature({ properties: { gid: "c", layer: "county", name: "Sangamon County" } }),
      makePeliasTestFeature({ properties: { gid: "r", layer: "region", name: "Illinois" } }),
    ];

    expect(capPreciseLayers(features)).toEqual(features);
  });

  it("keeps the precise hits it allows ahead of the coarse ones they were ranked above", () => {
    const features = [
      venue("agra", "Agra"),
      venue("aachen", "Aachen"),
      venue("graz", "Graz"),
      makePeliasTestFeature({ properties: { gid: "mumbai", layer: "locality", name: "Mumbai" } }),
    ];

    expect(capPreciseLayers(features).map((f) => f.properties.gid)).toEqual(["agra", "aachen", "mumbai"]);
  });
});

describe("dedupeBySimplifiedName", () => {
  it("keeps the first hit when several share the same display label", () => {
    const first = geocodeResultFromPelias(
      makePeliasTestFeature({
        properties: {
          gid: "openstreetmap:venue:1",
          layer: "venue",
          name: "Wall Street",
          locality: "New York",
          region: "New York",
          country: "United States",
        },
      }),
    );
    const duplicate = geocodeResultFromPelias(
      makePeliasTestFeature({
        properties: {
          gid: "openstreetmap:venue:2",
          layer: "venue",
          name: "Wall Street",
          locality: "New York",
          region: "New York",
          country: "United States",
        },
      }),
    );
    const other = geocodeResultFromPelias(
      makePeliasTestFeature({
        properties: {
          gid: "whosonfirst:neighbourhood:3",
          layer: "neighbourhood",
          name: "Wall Street",
          locality: "Huntsville",
          region: "Alabama",
          country: "United States",
        },
      }),
    );

    expect(first.simplifiedName).toBe("Wall Street, New York, United States");
    expect(dedupeBySimplifiedName([first, duplicate, other])).toEqual([first, other]);
  });
});

describe("geocodeResultFromPelias", () => {
  it("maps a city feature to a GeocodeResult", () => {
    const result = geocodeResultFromPelias(
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [2.3522, 48.8566] },
        bbox: [2.224, 48.815, 2.47, 48.902],
        properties: {
          gid: "whosonfirst:locality:101751119",
          layer: "locality",
          label: "Paris, Île-de-France, France",
          name: "Paris",
          locality: "Paris",
          region: "Île-de-France",
          country: "France",
        },
      }),
    );
    expect(result).toEqual({
      peliasGid: "whosonfirst:locality:101751119",
      name: "Paris, Île-de-France, France",
      simplifiedName: "Paris, Île-de-France, France",
      location: new LngLat(2.3522, 48.8566),
      bbox: { minLon: 2.224, minLat: 48.815, maxLon: 2.47, maxLat: 48.902 },
      isRegion: false,
    });
  });

  it("inserts a venue's street address into name, since Pelias's own label omits it", () => {
    const result = geocodeResultFromPelias(
      makePeliasTestFeature({
        properties: {
          layer: "venue",
          label: "Tour Eiffel, Paris, France",
          name: "Tour Eiffel",
          housenumber: "5",
          street: "Avenue Anatole France",
          locality: "Paris",
          region: "Paris",
          country: "France",
        },
      }),
    );
    expect(result.name).toBe("Tour Eiffel, 5 Avenue Anatole France, Paris, France");
    // The compact label shown in the dropdown stays unaffected.
    expect(result.simplifiedName).toBe("Tour Eiffel, Paris, France");
  });

  it("leaves a venue's name untouched when it has no street address", () => {
    const result = geocodeResultFromPelias(
      makePeliasTestFeature({
        properties: { layer: "venue", name: "Stonehenge", label: "Stonehenge, England, United Kingdom" },
      }),
    );
    expect(result.name).toBe("Stonehenge, England, United Kingdom");
  });

  it("leaves an address feature's name untouched, since its name is already the full street address", () => {
    const result = geocodeResultFromPelias(
      makePeliasTestFeature({
        properties: {
          layer: "address",
          label: "8 Place De L'Hotel De Ville, Paris, France",
          name: "8 Place De L'Hotel De Ville",
          housenumber: "8",
          street: "Place De L'Hotel De Ville",
        },
      }),
    );
    expect(result.name).toBe("8 Place De L'Hotel De Ville, Paris, France");
  });

  it("classifies region/country/county layers as regions", () => {
    expect(geocodeResultFromPelias(makePeliasTestFeature({ properties: { layer: "region" } })).isRegion).toBe(true);
    expect(geocodeResultFromPelias(makePeliasTestFeature({ properties: { layer: "country" } })).isRegion).toBe(true);
    expect(geocodeResultFromPelias(makePeliasTestFeature({ properties: { layer: "county" } })).isRegion).toBe(true);
    expect(geocodeResultFromPelias(makePeliasTestFeature({ properties: { layer: "macrocounty" } })).isRegion).toBe(
      true,
    );
  });

  it("classifies locality/venue/address layers as non-regions", () => {
    expect(geocodeResultFromPelias(makePeliasTestFeature({ properties: { layer: "locality" } })).isRegion).toBe(false);
    expect(geocodeResultFromPelias(makePeliasTestFeature({ properties: { layer: "venue" } })).isRegion).toBe(false);
    expect(geocodeResultFromPelias(makePeliasTestFeature({ properties: { layer: "address" } })).isRegion).toBe(false);
  });

  it("synthesizes a bbox for point results (precise address / venue) with no bbox", () => {
    const result = geocodeResultFromPelias(
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [-0.1276, 51.5074] },
        bbox: undefined,
        properties: { layer: "address", name: "10 Downing Street" },
      }),
    );
    // [maxLon, maxLat, minLon, minLat] around the point (±0.1).
    expect(result.bbox.maxLon).toBeCloseTo(-0.0276);
    expect(result.bbox.maxLat).toBeCloseTo(51.6074);
    expect(result.bbox.minLon).toBeCloseTo(-0.2276);
    expect(result.bbox.minLat).toBeCloseTo(51.4074);
  });

  it("wraps synthetic bbox longitudes across the antimeridian", () => {
    const east = geocodeResultFromPelias(
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [179.95, 0] },
        bbox: undefined,
        properties: { layer: "venue", name: "Near antimeridian east" },
      }),
    );
    // maxLon wraps past 180 → negative; minLon stays east of the line.
    // After HeroSearch remaps to RectArea this is lng_min > lng_max (wrapping).
    expect(east.bbox.maxLon).toBeCloseTo(-179.95);
    expect(east.bbox.minLon).toBeCloseTo(179.85);

    const west = geocodeResultFromPelias(
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [-179.95, 0] },
        bbox: undefined,
        properties: { layer: "venue", name: "Near antimeridian west" },
      }),
    );
    expect(west.bbox.maxLon).toBeCloseTo(-179.85);
    expect(west.bbox.minLon).toBeCloseTo(179.95);
  });

  it("clamps synthetic bbox latitudes at the poles", () => {
    const north = geocodeResultFromPelias(
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [0, 89.95] },
        bbox: undefined,
        properties: { layer: "venue", name: "Near north pole" },
      }),
    );
    expect(north.bbox.maxLat).toBe(90);
    expect(north.bbox.minLat).toBeCloseTo(89.85);

    const south = geocodeResultFromPelias(
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [0, -89.95] },
        bbox: undefined,
        properties: { layer: "venue", name: "Near south pole" },
      }),
    );
    expect(south.bbox.maxLat).toBeCloseTo(-89.85);
    expect(south.bbox.minLat).toBe(-90);
  });

  it("handles a sparse-hierarchy point (e.g. GPS in the desert)", () => {
    const result = geocodeResultFromPelias(
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [2.5, 23.4] },
        bbox: undefined,
        properties: {
          layer: "locality",
          label: "Somewhere, Algeria",
          name: "Somewhere",
          locality: undefined,
          region: undefined,
          country: "Algeria",
        },
      }),
    );
    expect(result.simplifiedName).toBe("Somewhere, Algeria");
    expect(result.location).toEqual(new LngLat(2.5, 23.4));
  });

  it("uses an optional display-area override for bbox and center", () => {
    const address = makePeliasTestFeature({
      geometry: { type: "Point", coordinates: [2.3522, 48.8566] },
      bbox: undefined,
      properties: {
        gid: "openstreetmap:address:1",
        layer: "address",
        name: "8 Place de l'Hôtel de Ville",
        locality: "Paris",
        locality_gid: "whosonfirst:locality:101751119",
        region: "Île-de-France",
        country: "France",
      },
    });
    const city = makePeliasTestFeature({
      geometry: { type: "Point", coordinates: [2.35, 48.85] },
      bbox: [2.22, 48.81, 2.47, 48.9],
      properties: {
        gid: "whosonfirst:locality:101751119",
        layer: "locality",
        name: "Paris",
        locality: "Paris",
      },
    });

    const result = geocodeResultFromPelias(address, city);
    expect(result.simplifiedName).toBe("8 Place de l'Hôtel de Ville, Paris, France");
    expect(result.location).toEqual(new LngLat(2.35, 48.85));
    expect(result.bbox).toEqual({ minLon: 2.22, minLat: 48.81, maxLon: 2.47, maxLat: 48.9 });
  });
});

describe("autocomplete", () => {
  it("returns normalized results and forwards the language", async () => {
    let requestedLang: string | null = null;
    let requestedText: string | null = null;
    mockPeliasAutocomplete((req) => {
      requestedLang = req.url.searchParams.get("lang");
      requestedText = req.url.searchParams.get("text");
      return [
        makePeliasTestFeature({
          properties: { name: "Paris", locality: "Paris", region: "Île-de-France", country: "France" },
        }),
      ];
    });

    const { results } = await autocomplete("paris", { locales: ["fr"] });

    expect(requestedText).toBe("paris");
    expect(requestedLang).toBe("fr");
    expect(results).toHaveLength(1);
    expect(results[0].simplifiedName).toBe("Paris, Île-de-France, France");
  });

  it("sends focus.point coordinates when a bias point is given", async () => {
    let params: URLSearchParams | undefined;
    mockPeliasAutocomplete((req) => {
      params = req.url.searchParams;
      return [makePeliasTestFeature()];
    });

    await autocomplete("london", { focus: { lat: 43.0, lon: -81.2 } });

    expect(params?.get("focus.point.lat")).toBe("43");
    expect(params?.get("focus.point.lon")).toBe("-81.2");
    // Bias only — a hard boundary filter would drop distant results entirely.
    expect([...params!.keys()].filter((key) => key.startsWith("boundary."))).toEqual([]);
  });

  it("omits focus.point entirely when no bias point is known", async () => {
    let params: URLSearchParams | undefined;
    mockPeliasAutocomplete((req) => {
      params = req.url.searchParams;
      return [makePeliasTestFeature()];
    });

    await autocomplete("london");

    // Not "" and not 0 — 0,0 is a real point in the Gulf of Guinea.
    expect(params?.has("focus.point.lat")).toBe(false);
    expect(params?.has("focus.point.lon")).toBe(false);
  });

  it("preserves the provider's ranking order, so bias is not undone", async () => {
    const londonOntario = makePeliasTestFeature({
      properties: {
        gid: "whosonfirst:locality:101735809",
        layer: "locality",
        name: "London",
        locality: "London",
        region: "Ontario",
        country: "Canada",
      },
    });
    const londonUk = makePeliasTestFeature({
      properties: {
        gid: "whosonfirst:locality:101750367",
        layer: "locality",
        name: "London",
        locality: "London",
        region: "England",
        country: "United Kingdom",
      },
    });
    mockPeliasAutocomplete(() => [londonOntario, londonUk]);

    const { results } = await autocomplete("london", {
      focus: { lat: 43.0, lon: -81.2 },
      preferCity: true,
    });

    expect(results.map((result) => result.simplifiedName)).toEqual([
      "London, Ontario, Canada",
      "London, England, United Kingdom",
    ]);
  });

  it("soft-reorders city hits when preferCity is set", async () => {
    mockPeliasAutocomplete(() => [
      makePeliasTestFeature({
        properties: {
          gid: "geonames:macrocounty:1",
          layer: "macrocounty",
          name: "Arrondissement de Lorient",
          locality: "Brandérion",
          localadmin: "Brandérion",
          region: "Morbihan",
          country: "France",
        },
      }),
      makePeliasTestFeature({
        properties: {
          gid: "whosonfirst:locality:2",
          layer: "locality",
          name: "Lorient",
          locality: "Lorient",
          region: "Morbihan",
          country: "France",
        },
      }),
    ]);

    const { results, features } = await autocomplete("Lorient", {
      preferCity: true,
    });

    // Displayed results are reordered; raw features keep provider order.
    expect(results[0].peliasGid).toBe("whosonfirst:locality:2");
    expect(results[0].simplifiedName).toBe("Lorient, Morbihan, France");
    expect(features[0].properties.gid).toBe("geonames:macrocounty:1");
  });

  it("keeps venue name and point geometry when preferCity is set", async () => {
    let placeCalled = false;
    mockPeliasAutocomplete(() => [
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [-74.008, 40.706] },
        bbox: undefined,
        properties: {
          gid: "openstreetmap:venue:1",
          layer: "venue",
          label: "Wall Street, New York, NY, USA",
          name: "Wall Street",
          locality: "New York",
          locality_gid: "whosonfirst:locality:85977539",
          region: "New York",
          country: "United States",
        },
      }),
    ]);
    mockPeliasPlace(() => {
      placeCalled = true;
      return [];
    });

    const { results } = await autocomplete("Wall Street", { preferCity: true });

    expect(placeCalled).toBe(false);
    expect(results[0].simplifiedName).toBe("Wall Street, New York, United States");
    expect(results[0].location).toEqual(new LngLat(-74.008, 40.706));
  });

  it("keeps venue point geometry when preferCity is off", async () => {
    let placeCalled = false;
    mockPeliasAutocomplete(() => [
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [-74.008, 40.706] },
        bbox: undefined,
        properties: {
          gid: "openstreetmap:venue:1",
          layer: "venue",
          name: "Wall Street",
          locality: "New York",
          locality_gid: "whosonfirst:locality:85977539",
          region: "New York",
          country: "United States",
        },
      }),
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [-74.009, 40.707] },
        bbox: undefined,
        properties: {
          gid: "openstreetmap:venue:2",
          layer: "venue",
          name: "Wall Street",
          locality: "New York",
          locality_gid: "whosonfirst:locality:85977539",
          region: "New York",
          country: "United States",
        },
      }),
    ]);
    mockPeliasPlace(() => {
      placeCalled = true;
      return [];
    });

    const { results } = await autocomplete("Wall Street");

    expect(placeCalled).toBe(false);
    // Precise mode: matched name, no city collapse; still dedupe identical labels.
    expect(results).toHaveLength(1);
    expect(results[0].simplifiedName).toBe("Wall Street, New York, United States");
    expect(results[0].location).toEqual(new LngLat(-74.008, 40.706));
    expect(results[0].bbox.maxLon).toBeCloseTo(-73.908);
  });

  it("collapses the label to the city while keeping precise geometry when collapseToCity is set", async () => {
    mockPeliasAutocomplete(() => [
      makePeliasTestFeature({
        geometry: { type: "Point", coordinates: [-74.008, 40.706] },
        bbox: undefined,
        properties: {
          gid: "openstreetmap:venue:1",
          layer: "venue",
          label: "Wall Street, New York, NY, USA",
          name: "Wall Street",
          locality: "New York",
          region: "New York",
          country: "United States",
        },
      }),
    ]);

    const { results } = await autocomplete("Wall Street", { collapseToCity: true });

    // Approximate-location fields must not leak the precise street/venue match.
    expect(results[0].simplifiedName).toBe("New York, United States");
    // Geometry is still the precise hit's own coordinate.
    expect(results[0].location).toEqual(new LngLat(-74.008, 40.706));
  });

  it("dedupes identical Paris labels from two sources in precise mode", async () => {
    mockPeliasAutocomplete(() => [
      makePeliasTestFeature({
        properties: {
          gid: "geonames:locality:6455259",
          layer: "locality",
          label: "Paris, France",
          name: "Paris",
          locality: "Paris",
          region: "Paris",
          country: "France",
        },
      }),
      makePeliasTestFeature({
        properties: {
          gid: "whosonfirst:locality:101751119",
          layer: "locality",
          label: "Paris, France",
          name: "Paris",
          locality: "Paris",
          region: "Paris",
          country: "France",
        },
      }),
    ]);

    const { results, features } = await autocomplete("Paris");

    expect(results.map((r) => r.simplifiedName)).toEqual(["Paris, France"]);
    expect(results[0].peliasGid).toBe("geonames:locality:6455259");
    expect(features).toHaveLength(2);
  });

  it("omits later hits that share a simplified display name", async () => {
    mockPeliasAutocomplete(() => [
      makePeliasTestFeature({
        properties: {
          gid: "openstreetmap:venue:1",
          layer: "venue",
          name: "Wall Street",
          locality: "New York",
          locality_gid: "whosonfirst:locality:85977539",
          region: "New York",
          country: "United States",
        },
      }),
      makePeliasTestFeature({
        properties: {
          gid: "openstreetmap:venue:2",
          layer: "venue",
          name: "Wall Street",
          locality: "New York",
          locality_gid: "whosonfirst:locality:85977539",
          region: "New York",
          country: "United States",
        },
      }),
      makePeliasTestFeature({
        properties: {
          gid: "whosonfirst:neighbourhood:3",
          layer: "neighbourhood",
          name: "Wall Street",
          locality: "Huntsville",
          region: "Alabama",
          country: "United States",
        },
      }),
    ]);
    mockPeliasPlace(() => [
      makePeliasTestFeature({
        bbox: [-74.26, 40.5, -73.7, 40.92],
        properties: {
          gid: "whosonfirst:locality:85977539",
          layer: "locality",
          name: "New York",
          locality: "New York",
        },
      }),
    ]);

    const { results, features } = await autocomplete("Wall Street", {
      preferCity: true,
    });

    expect(results.map((r) => r.simplifiedName)).toEqual([
      "Wall Street, New York, United States",
      "Wall Street, Huntsville, United States",
    ]);
    // Raw provider payload is unchanged for telemetry.
    expect(features).toHaveLength(3);
  });

  it("keeps city and state when they would otherwise share a label", async () => {
    mockPeliasAutocomplete(() => [
      makePeliasTestFeature({
        properties: {
          gid: "whosonfirst:locality:85977539",
          layer: "locality",
          label: "New York, NY, USA",
          name: "New York",
          locality: "New York",
          region: "New York",
          region_a: "NY",
          country: "United States",
        },
      }),
      makePeliasTestFeature({
        properties: {
          gid: "whosonfirst:region:85688543",
          layer: "region",
          label: "New York, USA",
          name: "New York",
          locality: undefined,
          region: "New York",
          region_a: "NY",
          country: "United States",
        },
      }),
    ]);

    const { results } = await autocomplete("New York", { preferCity: true });

    expect(results.map((r) => r.simplifiedName)).toEqual(["New York, NY, United States", "New York, United States"]);
    expect(results[1].isRegion).toBe(true);
  });

  it("does not abbreviate Madrid, which the provider itself labels without MD", async () => {
    mockPeliasAutocomplete(() => [
      makePeliasTestFeature({
        properties: {
          gid: "whosonfirst:locality:madrid",
          layer: "locality",
          label: "Madrid, Spain",
          name: "Madrid",
          locality: "Madrid",
          region: "Madrid",
          region_a: "MD",
          country: "Spain",
        },
      }),
      makePeliasTestFeature({
        properties: {
          gid: "whosonfirst:county:madrid",
          layer: "county",
          label: "Provincia de Madrid, Spain",
          name: "Provincia de Madrid",
          locality: undefined,
          region: "Madrid",
          region_a: "MD",
          country: "Spain",
        },
      }),
    ]);

    const { results } = await autocomplete("Madrid");

    expect(results.map((r) => r.simplifiedName)).toEqual(["Madrid, Spain", "Provincia de Madrid, Madrid, Spain"]);
  });

  it("throws a typed PeliasError on a non-ok response", async () => {
    mockPeliasAutocomplete(() => {
      throw new HttpError(500, "boom");
    });

    await expect(autocomplete("paris")).rejects.toBeInstanceOf(PeliasError);
  });

  it("classifies a non-ok response as an http error with its status", async () => {
    mockPeliasAutocomplete(() => {
      throw new HttpError(429, "slow down");
    });

    await expect(autocomplete("paris")).rejects.toMatchObject({ kind: "http", status: 429 });
  });

  it("classifies a non-JSON 200 body as an invalid response", async () => {
    mockPeliasAutocomplete(() => {
      throw new HttpError(200, "<html>proxy error</html>");
    });

    await expect(autocomplete("paris")).rejects.toMatchObject({ kind: "invalid_response", status: undefined });
  });

  it("classifies a caller cancellation as aborted, not a timeout", async () => {
    // jsdom's fetch does not honour abort signals, so simulate the rejection.
    const fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new DOMException("aborted", "AbortError"));
    const controller = new AbortController();
    controller.abort();

    await expect(autocomplete("paris", { signal: controller.signal })).rejects.toMatchObject({ kind: "aborted" });
    fetchSpy.mockRestore();
  });
});

describe("reverse", () => {
  const reverseHandler = (features: PeliasFeature[]) => {
    const captured: { params?: URLSearchParams } = {};
    mockPeliasReverse((req) => {
      captured.params = req.url.searchParams;
      return features;
    });
    return captured;
  };

  it("sends the point and language, and normalizes the response", async () => {
    const captured = reverseHandler([
      makePeliasTestFeature({
        properties: {
          gid: "openstreetmap:address:1",
          layer: "address",
          label: "8 Place De L'Hotel De Ville, Paris, France",
          name: "8 Place De L'Hotel De Ville",
          locality: "Paris",
          region: "Île-de-France",
          country: "France",
        },
      }),
    ]);

    const { results } = await reverse(48.8566, 2.3522, { locales: ["fr"] });

    expect(captured.params?.get("point.lat")).toBe("48.8566");
    expect(captured.params?.get("point.lon")).toBe("2.3522");
    expect(captured.params?.get("lang")).toBe("fr");
    // Fine mode: no layers restriction, so addresses and venues can come back.
    expect(captured.params?.has("layers")).toBe(false);
    expect(results[0].simplifiedName).toBe("8 Place De L'Hotel De Ville, Paris, France");
    expect(results[0].peliasGid).toBe("openstreetmap:address:1");
  });

  it("keeps an address name and point geometry when preferCity is set", async () => {
    reverseHandler([
      makePeliasTestFeature({
        bbox: undefined,
        geometry: { type: "Point", coordinates: [2.3512, 48.8565] },
        properties: {
          gid: "openstreetmap:address:1",
          layer: "address",
          label: "8 Place De L'Hotel De Ville, Paris, France",
          name: "8 Place De L'Hotel De Ville",
          locality: "Paris",
          locality_gid: "whosonfirst:locality:101751119",
          region: "Île-de-France",
          country: "France",
        },
      }),
    ]);
    let placeCalled = false;
    mockPeliasPlace(() => {
      placeCalled = true;
      return [makePeliasTestFeature()];
    });

    const { results } = await reverse(48.8565, 2.3512, { preferCity: true });

    expect(placeCalled).toBe(false);
    expect(results[0].simplifiedName).toBe("8 Place De L'Hotel De Ville, Paris, France");
    expect(results[0].location).toEqual(new LngLat(2.3512, 48.8565));
  });

  it("keeps the street when preferCity is off", async () => {
    let placeCalled = false;
    reverseHandler([
      makePeliasTestFeature({
        bbox: undefined,
        geometry: { type: "Point", coordinates: [2.3512, 48.8565] },
        properties: {
          gid: "openstreetmap:address:1",
          layer: "address",
          label: "8 Place De L'Hotel De Ville, Paris, France",
          name: "8 Place De L'Hotel De Ville",
          locality: "Paris",
          locality_gid: "whosonfirst:locality:101751119",
          region: "Île-de-France",
          country: "France",
        },
      }),
    ]);
    mockPeliasPlace(() => {
      placeCalled = true;
      return [];
    });

    const { results } = await reverse(48.8565, 2.3512);

    expect(placeCalled).toBe(false);
    expect(results[0].simplifiedName).toBe("8 Place De L'Hotel De Ville, Paris, France");
    expect(results[0].location).toEqual(new LngLat(2.3512, 48.8565));
  });

  it("returns the provider's coarse fallback for a sparse coordinate", async () => {
    // What api.geocode.earth actually answers in the middle of the Sahara.
    reverseHandler([
      makePeliasTestFeature({
        bbox: undefined,
        geometry: { type: "Point", coordinates: [25.6628, 23.4162] },
        properties: {
          gid: "whosonfirst:county:1108739523",
          layer: "county",
          label: "El-Wahat El-Dakhlah, WJ, Egypt",
          name: "El-Wahat El-Dakhlah",
          locality: undefined,
          region: "WJ",
          country: "Egypt",
        },
      }),
    ]);

    const { results } = await reverse(23.4162, 25.6628);

    expect(results).toHaveLength(1);
    expect(results[0].simplifiedName).toBe("El-Wahat El-Dakhlah, WJ, Egypt");
  });

  it("returns an ocean feature at sea rather than nothing", async () => {
    reverseHandler([
      makePeliasTestFeature({
        bbox: undefined,
        geometry: { type: "Point", coordinates: [-30.0, 0.0] },
        properties: {
          gid: "whosonfirst:ocean:1",
          layer: "ocean",
          label: "South Atlantic Ocean",
          name: "South Atlantic Ocean",
          locality: undefined,
          region: undefined,
          country: undefined,
        },
      }),
    ]);

    const { results } = await reverse(0, -30);

    expect(results[0].simplifiedName).toBe("South Atlantic Ocean");
  });

  it("treats an empty response as a normal empty result, not an error", async () => {
    reverseHandler([]);

    await expect(reverse(0, 0)).resolves.toEqual({
      results: [],
      features: [],
    });
  });

  it("throws a typed PeliasError on a non-ok response", async () => {
    mockPeliasReverse(() => {
      throw new HttpError(503, "down");
    });

    await expect(reverse(48.8566, 2.3522)).rejects.toBeInstanceOf(PeliasError);
  });
});
