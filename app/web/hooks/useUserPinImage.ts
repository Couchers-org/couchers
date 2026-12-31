import { loadMapUserPins } from "features/search/utils/mapUtils";
import { useEffect, useState } from "react";
import { MapRef } from "react-map-gl/maplibre";
import { isMapAvailable } from "utils/isMapAvailable";

export const useUserPinImage = (mapRef: React.RefObject<MapRef | null>) => {
  const [isUserPinLoaded, setIsUserPinLoaded] = useState(false);

  useEffect(() => {
    const handleLoad = async () => {
      if (mapRef.current) {
        await loadMapUserPins(mapRef);
        if (isMapAvailable(mapRef.current?.getMap()) && mapRef.current?.hasImage("user-pin")) {
          setIsUserPinLoaded(true);
        }
      }
    };

    const map = mapRef.current;
    if (map?.isStyleLoaded()) {
      handleLoad();
    } else if (map) {
      map.on("load", handleLoad);
      return () => {
        map.off("load", handleLoad);
      };
    }
  }, [mapRef]);

  return isUserPinLoaded;
};
