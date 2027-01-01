import { loadMapUserPins } from "features/search/utils/mapUtils";
import { useCallback, useState } from "react";
import { MapRef } from "react-map-gl/maplibre";
import { isMapAvailable } from "utils/isMapAvailable";

export const useUserPinImage = (mapRef: React.RefObject<MapRef | null>) => {
  const [isUserPinLoaded, setIsUserPinLoaded] = useState(false);

  const loadUserPinImage = useCallback(async () => {
    if (!mapRef.current) return;

    await loadMapUserPins(mapRef);

    const map = mapRef.current?.getMap();
    if (isMapAvailable(map) && mapRef.current?.hasImage("user-pin")) {
      setIsUserPinLoaded(true);
    }
  }, [mapRef]);

  return { isUserPinLoaded, loadUserPinImage };
};
