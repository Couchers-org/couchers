import { Box, Theme, Typography, useMediaQuery } from "@mui/material";
import { appGetLayout } from "components/AppRoute";
import { ChatBubbleIcon } from "components/Icons";
import ViewportHeightPage from "components/ViewportHeightPage";
import AllMessagesTab from "features/messages/AllMessagesTab";
import CreateGroupChat from "features/messages/groupchats/CreateGroupChat";
import GroupChatView from "features/messages/groupchats/GroupChatView";
import MessagesHeader from "features/messages/MessagesHeader";
import HostRequestView from "features/messages/requests/HostRequestView";
import NotFoundPage from "features/NotFoundPage";
import { useTranslation } from "i18n";
import { GLOBAL, MESSAGES, NOTIFICATIONS, PROFILE, PUBLIC_TRIPS } from "i18n/namespaces";
import { translationStaticProps } from "i18n/server-side-translations";
import { GetStaticPaths, GetStaticProps } from "next";
import { useRouter } from "next/router";
import { messageTypeStrings } from "routes";

export const getStaticPaths: GetStaticPaths = () => ({
  paths: [],
  fallback: "blocking",
});

export const getStaticProps: GetStaticProps = translationStaticProps([
  GLOBAL,
  MESSAGES,
  NOTIFICATIONS,
  PROFILE,
  PUBLIC_TRIPS,
]);
export default function MessagesPage() {
  const { t } = useTranslation(MESSAGES);
  const split = useMediaQuery((theme: Theme) => theme.breakpoints.up("md"));
  const router = useRouter();
  const slugs =
    typeof router.query.slug === "undefined"
      ? ["all"]
      : typeof router.query.slug === "string"
        ? [router.query.slug]
        : router.query.slug;

  const tab = messageTypeStrings.find((valid) => valid === slugs[0]);

  const [kind, id] = slugs;
  const threadId = Number.parseInt(id);
  const isList = tab && !id;
  if (!isList && (Number.isNaN(threadId) || (kind !== "chats" && kind !== "request"))) return <NotFoundPage />;

  const list = (
    <>
      <MessagesHeader showCompose={!split || !isList} tab={isList ? tab : "all"} />
      <AllMessagesTab />
    </>
  );
  const thread = isList ? null : kind === "chats" ? (
    <GroupChatView key={threadId} chatId={threadId} />
  ) : (
    <HostRequestView key={threadId} hostRequestId={threadId} />
  );

  if (!split) return thread ?? list;
  return (
    <ViewportHeightPage
      sx={{
        display: "grid",
        borderTop: "1px solid var(--mui-palette-divider)",
        gridTemplateColumns: "clamp(330px, 29vw, 410px) minmax(0, 1fr)",
        gridTemplateRows: "minmax(0,1fr)",
      }}
    >
      <Box
        sx={{ overflowY: "auto", bgcolor: "background.paper", borderInlineEnd: "1px solid var(--mui-palette-divider)" }}
      >
        {list}
      </Box>
      {thread ? (
        <Box sx={{ minWidth: 0, bgcolor: "background.paper" }}>{thread}</Box>
      ) : (
        <Box sx={{ display: "grid", placeContent: "center", justifyItems: "center", gap: 2, color: "text.secondary" }}>
          <Box
            sx={{
              display: "grid",
              placeItems: "center",
              borderRadius: "50%",
              width: 64,
              height: 64,
              bgcolor: "action.selected",
            }}
          >
            <ChatBubbleIcon sx={{ fontSize: 30, color: "primary.main" }} />
          </Box>
          <Typography variant="h2" color="text.primary">
            {t("messages_page.title")}
          </Typography>
          <Typography variant="body2" sx={{ mt: -1, mb: 1 }}>
            {t("messages_page.select_conversation")}
          </Typography>
          <CreateGroupChat labeled />
        </Box>
      )}
    </ViewportHeightPage>
  );
}

MessagesPage.getLayout = appGetLayout({
  variant: "full-width",
  noFooter: true,
});
