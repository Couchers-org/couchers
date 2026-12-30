import { createSvgIcon } from "@mui/material/utils";
import type { ReactNode } from "react";

function lineIcon(name: string, drawing: ReactNode) {
  return createSvgIcon(
    <g fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      {drawing}
    </g>,
    name,
  );
}

export const Pin = lineIcon(
  "Pin",
  <>
    <path d="M19.6 10c0 5.1-5.25 10-7 11.4a1 1 0 0 1-1.2 0C9.65 20 4.4 15.1 4.4 10a7.6 7.6 0 1 1 15.2 0Z" />
    <circle cx="12" cy="10" r="2.7" />
  </>,
);
export const Sofa = lineIcon(
  "Sofa",
  <>
    <path d="M4.5 10V8A3.5 3.5 0 0 1 8 4.5h8A3.5 3.5 0 0 1 19.5 8v2M5 18.5V20m14-1.5V20" />
    <path d="M6.5 14.2v-2a2.25 2.25 0 1 0-4.5 0v3.3a3 3 0 0 0 3 3h14a3 3 0 0 0 3-3v-3.3a2.25 2.25 0 1 0-4.5 0v2Z" />
  </>,
);
export const Message = lineIcon(
  "Message",
  <>
    <path d="M12 3c6.2 0 9.5 3.3 9.5 8.4s-3.4 8.5-9.5 8.5c-1.4 0-2.6-.15-3.7-.5L3 21l1.25-5.1A8.3 8.3 0 0 1 2.5 11.4C2.5 6.3 5.9 3 12 3Z" />
    <path d="M7.8 10h8.4m-8.4 3.5h5" />
  </>,
);
export const Globe = lineIcon(
  "Globe",
  <>
    <circle cx="12" cy="12" r="9.4" />
    <ellipse cx="12" cy="12" rx="4.1" ry="9.4" />
    <path d="M2.6 12h18.8" />
  </>,
);
export const Coffee = lineIcon(
  "Coffee",
  <>
    <path d="M3 9h14v6a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6Zm14 .5h1.3a3.4 3.4 0 0 1 0 6.8H17M6 3v2m4-3v3m4-2v2" />
  </>,
);
export const Guests = lineIcon(
  "Guests",
  <>
    <circle cx="9" cy="7.5" r="3.7" />
    <path d="M2.5 20v-1.4c0-2.7 2.6-4.4 6.5-4.4s6.5 1.7 6.5 4.4V20M15.5 4a3.7 3.7 0 0 1 0 7M18 14.6c2.2.65 3.5 2.1 3.5 4V20" />
  </>,
);
export const Bed = lineIcon(
  "Bed",
  <>
    <path d="M2 18V7m20 11v-4a3 3 0 0 0-3-3h-8v4M2 15h20" />
    <rect x="4.5" y="9" width="4" height="3.5" rx="1.5" />
  </>,
);
export const Nights = lineIcon(
  "Nights",
  <>
    <path d="M21.2 14.1A9.4 9.4 0 1 1 10 2.8a8.3 8.3 0 0 0 11.2 11.3ZM17.5 3v5m-2.5-2.5h5" />
  </>,
);
export const Photos = lineIcon(
  "Photos",
  <>
    <rect x="6.5" y="2.5" width="15" height="15" rx="3" />
    <path d="M2.5 7v11.5a3 3 0 0 0 3 3H17M7 15l4-4 2.4 2.3 4-4.1 4 4.1" />
    <circle cx="11.2" cy="7" r="1.2" fill="currentColor" stroke="none" />
  </>,
);
export const Previous = lineIcon("Previous", <path d="m14.5 5-7 7 7 7" />);
export const Next = lineIcon("Next", <path d="m9.5 5 7 7-7 7" />);
export const Dismiss = lineIcon("Dismiss", <path d="m5 5 14 14M19 5 5 19" />);
export const Fit = lineIcon("Fit", <path d="M3 9h6V3M3 3l6 6m12 0h-6V3m6 0-6 6M3 15h6v6m-6 0 6-6m12 0h-6v6m6 0-6-6" />);
export const Zoom = lineIcon(
  "Zoom",
  <>
    <circle cx="10" cy="10" r="6.8" />
    <path d="m15 15 6 6M10 7v6M7 10h6" />
  </>,
);
export const OpenDoor = lineIcon(
  "OpenDoor",
  <>
    <path d="M3 20h3V5a1 1 0 0 1 .8-1l7-1.6a.9.9 0 0 1 1.1.9v17.4a.9.9 0 0 1-1.1.9L6 20M15 5h2a2 2 0 0 1 2 2v13h2" />
    <circle cx="11.7" cy="12.3" r="1" fill="currentColor" stroke="none" />
  </>,
);

export const Home = lineIcon(
  "Home",
  <path d="M3 10a2 2 0 0 1 .8-1.6l7-5.4a2 2 0 0 1 2.4 0l7 5.4A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2h-4v-6a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v6H5a2 2 0 0 1-2-2Z" />,
);
export const Search = lineIcon(
  "Search",
  <>
    <circle cx="10.4" cy="10.4" r="7.5" />
    <path d="m16 16 5 5" />
  </>,
);
export const Calendar = lineIcon(
  "Calendar",
  <>
    <rect x="3" y="5" width="18" height="16" rx="3" />
    <path d="M7.5 3v4M16.5 3v4M3 10h18M8 14h.3m3.7 0h.3M16 14h.3M8 17h.3m3.7 0h.3" />
  </>,
);
export const Bell = lineIcon(
  "Bell",
  <path d="M6 9a6 6 0 0 1 12 0c0 3 .8 4.2 2 6.3.6 1 .2 2.2-1.2 2.2H5.2c-1.4 0-1.8-1.2-1.2-2.2C5.2 13.2 6 12 6 9Zm3.5 11a3 3 0 0 0 5 0" />,
);
export const Map = lineIcon("Map", <path d="m2.5 5 6-2.5L15 5l6.5-2.5V19L15 21.5 8.5 19l-6 2.5ZM8.5 3v15M15 5v16" />);
export const Plane = lineIcon(
  "Plane",
  <path d="m10 10 7-7c2.8-2.5 5.9-.2 3.4 3L14 13l2 7-2 2-4-6-4 3-.2 2L2 17.2l2.8-.2 3-4-6-4 1.7-1.8Z" />,
);
export const Arrow = lineIcon("Arrow", <path d="M4 12h16m-7-7 7 7-7 7" />);
export const Save = lineIcon("Save", <path d="M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4.5L5 21Z" />);
export const Filter = lineIcon("Filter", <path d="M3 5.5h18M3 12h12M3 18.5h6" />);
