import { AddRounded } from "@mui/icons-material";
import { Box, Button, styled, Typography } from "@mui/material";
import PageTitle from "components/PageTitle";
import StyledLink from "components/StyledLink";
import { Trans, useTranslation } from "i18n";
import { COMMUNITIES, GLOBAL } from "i18n/namespaces";
import Link from "next/link";
import { useRouter } from "next/router";
import { crashCalendarRoute, newEventRoute } from "routes";
import { theme } from "theme";

import DiscoverEventsList from "../events/DiscoverEventsList";
import MyEventsList from "./MyEventsList";

const StyledHeaderRow = styled("div")(() => ({
  display: "flex",
  justifyContent: "space-between",
  width: "100%",
  alignItems: "center",
  gap: theme.spacing(2),
  flexWrap: "wrap",
}));

const EventsPage = () => {
  const router = useRouter();
  const mine = router.asPath.split("#")[1] === "my-events";

  const { t } = useTranslation([GLOBAL, COMMUNITIES]);

  const tabs = (
    <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
      {(["discover", "my-events"] as const).map((section) => (
        <Button
          key={section}
          component={Link}
          href={`#${section}`}
          scroll={false}
          aria-current={(section === "my-events") === mine ? "page" : undefined}
          sx={{ color: "text.secondary", "&[aria-current]": { color: "primary.main", bgcolor: "action.selected" } }}
        >
          {section === "discover" ? t("communities:upcoming_events") : t("communities:your_events")}
        </Button>
      ))}
    </Box>
  );
  return (
    <div>
      <StyledHeaderRow>
        <PageTitle>{t("communities:events_title")}</PageTitle>
        <Button startIcon={<AddRounded />} variant="contained" onClick={() => router.push(newEventRoute)}>
          {t("communities:create_new_event")}
        </Button>
      </StyledHeaderRow>
      {mine ? <MyEventsList tabs={tabs} /> : <DiscoverEventsList tabs={tabs} />}
      <Typography variant="body2" sx={{ my: 3 }}>
        <Trans
          t={t}
          i18nKey="communities:couch_crashes_prompt"
          components={{ crashesLink: <StyledLink href={crashCalendarRoute} /> }}
        />
      </Typography>
    </div>
  );
};

export default EventsPage;
