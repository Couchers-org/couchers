import { styled, Typography, TypographyProps } from "@mui/material";
import { CalendarIcon, ChatBubbleIcon, GuestsIcon, HomeIcon, SearchIcon } from "components/Icons";
import NotificationBadge from "components/NotificationBadge";
import Link from "next/link";
import { useRouter } from "next/router";
import { baseRoute, communitiesRoute, dashboardRoute, eventsRoute, messagesRoute, searchRoute } from "routes";

const routeIcons: Record<string, typeof HomeIcon> = {
  [dashboardRoute]: HomeIcon,
  [searchRoute]: SearchIcon,
  [messagesRoute]: ChatBubbleIcon,
  [eventsRoute]: CalendarIcon,
  [communitiesRoute]: GuestsIcon,
};

interface NavButtonProps {
  route: string;
  label: string;
  labelVariant?: Exclude<TypographyProps["variant"], undefined>;
  notificationCount?: number;
}

const StyledNextLink = styled(Link, {
  shouldForwardProp: (prop) => prop !== "isNotification" && prop !== "isSelected",
})<{
  isNotification: boolean;
  isSelected: boolean;
}>(({ theme, isNotification, isSelected }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(0.75),
  maxWidth: "10.5rem",
  padding: theme.spacing(1, 1.5),
  ...(isNotification && { marginRight: "0.8rem" }),
  ...(isSelected && {
    color: "var(--mui-palette-primary-main)",
    backgroundColor: "var(--mui-palette-action-selected)",
  }),
}));

export default function NavButton({ route, label, labelVariant = "h4", notificationCount }: NavButtonProps) {
  const router = useRouter();
  const Icon = routeIcons[route];
  const path = router.pathname;
  const isActive =
    path === route ||
    (route !== baseRoute && path.startsWith(`${route}/`)) ||
    (route === communitiesRoute && path.startsWith("/community/"));

  return (
    <StyledNextLink
      aria-current={isActive ? "page" : undefined}
      title={label}
      href={route}
      isNotification={!!notificationCount}
      isSelected={isActive}
    >
      <NotificationBadge count={notificationCount}>
        {Icon && <Icon fontSize="small" />}
        <Typography variant={labelVariant} component="span" noWrap>
          {label}
        </Typography>
      </NotificationBadge>
    </StyledNextLink>
  );
}
