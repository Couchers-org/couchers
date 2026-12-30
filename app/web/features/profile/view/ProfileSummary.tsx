import { Box, Button, Divider, Typography } from "@mui/material";
import Avatar from "components/Avatar";
import { BedIcon, ChevronRightIcon, GuestsIcon } from "components/Icons";
import Markdown from "components/Markdown";
import { sleepingArrangementLabelsShort } from "features/profile/constants";
import { useReferencesReceived } from "features/profile/hooks/referencesHooks";
import { useProfileUser } from "features/profile/hooks/useProfileUser";
import { useLiteUsers } from "features/userQueries/useLiteUsers";
import { useTranslation } from "i18n";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import { SleepingArrangement } from "proto/api_pb";
import { useInView } from "react-intersection-observer";
import { UserTab } from "routes";

import { ProfileSection } from "./About";

interface ProfileSummaryProps {
  onTabChange: (tab: UserTab) => void;
  showMod: boolean;
}

function LatestReference() {
  const user = useProfileUser();
  const { data } = useReferencesReceived(user, "all");
  const reference = data?.pages[0]?.referencesList[0];
  const { data: authors } = useLiteUsers(reference ? [reference.fromUserId] : []);
  const author = reference && authors?.get(reference.fromUserId);
  if (!author || !reference) return null;
  return (
    <Box sx={{ display: "flex", alignItems: "flex-start", gap: 2, mb: 2.75 }}>
      <Avatar user={author} />
      <Box>
        <Typography component="strong" sx={{ fontWeight: 500 }}>
          {author.name}
        </Typography>
        <Typography sx={{ whiteSpace: "pre-line" }}>{reference.text}</Typography>
      </Box>
    </Box>
  );
}

export default function ProfileSummary({ onTabChange, showMod }: ProfileSummaryProps) {
  const { t } = useTranslation([PROFILE, GLOBAL]);
  const user = useProfileUser();
  const { ref, inView } = useInView({ triggerOnce: true, rootMargin: "200px" });
  const capacity = user.maxGuests?.value;
  const room =
    user.sleepingArrangement > SleepingArrangement.SLEEPING_ARRANGEMENT_UNKNOWN
      ? sleepingArrangementLabelsShort(t)[user.sleepingArrangement]
      : undefined;
  return (
    <>
      <ProfileSection>
        <Typography variant="h2">{t("staying_with", { name: user.name })}</Typography>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: 2,
            flexWrap: "wrap",
            mb: 1.5,
            "& span": { display: "flex", alignItems: "center", gap: 1 },
            "& svg": { color: "primary.main" },
          }}
        >
          {!!capacity && (
            <span>
              <GuestsIcon fontSize="small" />
              {t("guest_capacity", { count: capacity })}
            </span>
          )}
          {room && (
            <span>
              <BedIcon fontSize="small" />
              {room}
            </span>
          )}
        </Box>
        {user.aboutPlace && <Markdown source={user.aboutPlace} />}
        {user.houseRules?.value && (
          <>
            <Divider sx={{ my: 2 }} />
            <Typography variant="h3">{t("home_info_headings.house_rules")}</Typography>
            <Markdown source={user.houseRules.value} />
          </>
        )}
        <Button
          endIcon={<ChevronRightIcon />}
          onClick={() => onTabChange("home")}
          sx={{ mt: 1, marginInlineStart: -1.5 }}
        >
          {t("heading.home")}
        </Button>
      </ProfileSection>
      <ProfileSection ref={ref}>
        <Typography variant="h2">
          {t("heading.references")} ({user.numReferences})
        </Typography>
        {inView && !!user.numReferences && <LatestReference />}
        <Divider />
        <Button
          endIcon={<ChevronRightIcon />}
          onClick={() => onTabChange("references")}
          sx={{ mt: 1.5, marginInlineStart: -1.5 }}
        >
          {user.numReferences ? t("all_references", { count: user.numReferences }) : t("heading.references")}
        </Button>
      </ProfileSection>
      {showMod && <Button onClick={() => onTabChange("mod")}>{t("global:mod")}</Button>}
    </>
  );
}
