import { ExpandMore } from "@mui/icons-material";
import { styled, useTheme } from "@mui/material";
import Button from "components/Button";
import { useTranslation } from "i18n";
import { PROFILE } from "i18n/namespaces";
import { User } from "proto/api_pb";
import { ReactNode, useLayoutEffect, useRef, useState } from "react";
import { ComposableMap, Geographies, Geography } from "react-simple-maps";

import { useRegions } from "../hooks/useRegions";

const StyledCard = styled("section")(({ theme }) => ({
  marginTop: theme.spacing(3),
  display: "grid",
  gridTemplateColumns: "1fr",
  gap: theme.spacing(1),
  alignItems: "center",
  padding: theme.spacing(2, 2.25),
  border: "1px solid var(--mui-palette-divider)",
  borderRadius: 16,
  [theme.breakpoints.up("md")]: {
    // a small map beside the lists
    gridTemplateColumns: "240px 1fr",
    gap: theme.spacing(3.5),
  },
}));

const StyledList = styled("div")(({ theme }) => ({
  display: "flex",
  gap: theme.spacing(1.25),
  alignItems: "flex-start",
  padding: theme.spacing(1, 0),
  lineHeight: 1.4,
}));

const StyledDot = styled("span")<{ color: string }>(({ color }) => ({
  width: 10,
  height: 10,
  borderRadius: "50%",
  backgroundColor: color,
  marginTop: 5,
  flexShrink: 0,
}));

const StyledLabel = styled("div")({
  fontSize: "0.75rem", // 12px
  color: "var(--mui-palette-text-secondary)",
});

const StyledRegions = styled("div")<{ clamped: boolean }>(({ clamped }) => ({
  fontSize: "0.9375rem", // 15px
  ...(clamped && {
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
  }),
}));

function RegionList({ dotColor, label, children }: { dotColor: string; label: string; children: ReactNode }) {
  return (
    <StyledList>
      <StyledDot color={dotColor} aria-hidden />
      <div style={{ minWidth: 0 }}>
        <StyledLabel>{label}</StyledLabel>
        {children}
      </div>
    </StyledList>
  );
}

/** Where they've lived and travelled, as a small map with the two lists beside it. Long lists show two lines. */
export default function ProfileTravel({ user }: { user: User.AsObject }) {
  const { t } = useTranslation(PROFILE);
  const theme = useTheme();
  const { regions } = useRegions();
  const [showAll, setShowAll] = useState(false);
  const [isLong, setIsLong] = useState(false);
  const travelledRef = useRef<HTMLDivElement>(null);

  const regionNames = (codes: string[]) =>
    regions && codes.length > 0 ? codes.map((code) => regions[code]).join(", ") : t("regions_empty_state");
  const lived = regionNames(user.regionsLivedList);
  const travelled = regionNames(user.regionsVisitedList);

  // only offer "Show all" when the list is cut off at two lines
  useLayoutEffect(() => {
    const el = travelledRef.current;
    if (el && !showAll) setIsLong(el.scrollHeight > el.clientHeight + 1);
  }, [travelled, showAll]);

  return (
    <StyledCard aria-label={t("heading.map_section")}>
      <ComposableMap projection="geoEqualEarth" width={400} height={210} projectionConfig={{ scale: 72 }}>
        <Geographies geography={"/regions.json"}>
          {({ geographies }) =>
            geographies.map((geo) => {
              let color = theme.palette.grey[200];
              if (regions && typeof geo.id === "string") {
                if (user.regionsLivedList.includes(geo.id)) {
                  color = theme.palette.primary.main;
                } else if (user.regionsVisitedList.includes(geo.id)) {
                  color = theme.palette.secondary.main;
                }
              }
              return <Geography key={geo.rsmKey} geography={geo} fill={color} />;
            })
          }
        </Geographies>
      </ComposableMap>
      <div>
        <RegionList dotColor={theme.palette.primary.main} label={t("heading.lived_section")}>
          <StyledRegions clamped={false}>{lived}</StyledRegions>
        </RegionList>
        <RegionList
          dotColor={theme.palette.secondary.main}
          label={t("heading.travelled_to_with_number", { number: user.regionsVisitedList.length })}
        >
          <StyledRegions ref={travelledRef} clamped={!showAll}>
            {travelled}
          </StyledRegions>
          {isLong && !showAll && (
            <Button
              variant="text"
              size="small"
              startIcon={<ExpandMore />}
              onClick={() => setShowAll(true)}
              sx={{ marginInlineStart: -1 }}
            >
              {t("heading.travelled_to_show_all", { number: user.regionsVisitedList.length })}
            </Button>
          )}
        </RegionList>
      </div>
    </StyledCard>
  );
}
