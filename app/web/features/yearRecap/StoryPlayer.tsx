import { ChevronLeftRounded, ChevronRightRounded, CloseRounded, ShareRounded } from "@mui/icons-material";
import { Alert, Button, styled, useMediaQuery } from "@mui/material";
import IconButton from "components/IconButton";
import { useLogEvent } from "features/analytics/hooks";
import { startConfetti } from "features/celebration100k/animation";
import { useTranslation } from "i18n";
import { YEAR_RECAP } from "i18n/namespaces";
import { useRouter } from "next/router";
import Sentry from "platform/sentry";
import { YearRecap, YearRecapCityCardKind } from "proto/account_pb";
import { useCallback, useEffect, useRef, useState } from "react";
import { dashboardRoute } from "routes";
import { useIsNativeEmbed, useIsSupportedInApp } from "utils/nativeLink";

import { personalityKey } from "./enumKeys";
import { getInviteUrl } from "./inviteUrl";
import { copyText, postcardToPng, sharePostcard } from "./share";
import { isShareable, SlideId } from "./slideList";
import Slide from "./Slides";

// the page padding, top bar, controls and gaps around the postcard
const PLAYER_CHROME_HEIGHT = 152;
const POSTCARD_MAX_WIDTH = 388;
const POSTCARD_MIN_WIDTH = 260;

// as wide as fits the screen's height, so the whole postcard shows without scrolling
const fitPostcardWidth = (navHeight: string) =>
  `clamp(${POSTCARD_MIN_WIDTH}px, (100dvh - ${navHeight} - ${PLAYER_CHROME_HEIGHT}px) * 9 / 16, ${POSTCARD_MAX_WIDTH}px)`;

const StyledPlayer = styled("div")(({ theme }) => ({
  width: "100%",
  // on phones the postcard keeps a gutter from the screen edges
  maxWidth: `calc(${fitPostcardWidth(theme.shape.navPaddingXs)} + ${theme.spacing(4)})`,
  [theme.breakpoints.up("sm")]: {
    maxWidth: `calc(${fitPostcardWidth(theme.shape.navPaddingSmUp)} + ${theme.spacing(4)})`,
  },
  marginInline: "auto",
  paddingInline: theme.spacing(2),
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing(1.5),
}));

const StyledTopBar = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1),
}));

const StyledProgress = styled("div")({
  flex: 1,
  display: "flex",
  gap: 3,
});

// each segment jumps to its postcard; the padding makes the thin bar easy to tap
const StyledProgressStep = styled("button", { shouldForwardProp: (prop) => prop !== "isDone" })<{ isDone: boolean }>(
  ({ isDone }) => ({
    flex: 1,
    border: 0,
    paddingBlock: 10,
    paddingInline: 0,
    background: "none",
    cursor: "pointer",
    "&::before": {
      content: '""',
      display: "block",
      height: 4,
      borderRadius: 2,
      backgroundColor: isDone ? "var(--mui-palette-primary-main)" : "var(--mui-palette-divider)",
    },
    "&:focus-visible": { outline: "2px solid var(--mui-palette-primary-main)", outlineOffset: 2 },
  }),
);

const StyledStage = styled("div")(({ theme }) => ({
  position: "relative",
  borderRadius: theme.spacing(2.5),
  overflow: "hidden",
  boxShadow: theme.shadows[6],
}));

const StyledTapZone = styled("button")({
  position: "absolute",
  top: 0,
  bottom: 0,
  zIndex: 1,
  border: 0,
  padding: 0,
  background: "none",
  cursor: "pointer",
  "&:focus-visible": { outline: "3px solid var(--mui-palette-secondary-main)", outlineOffset: -3 },
});

// the couch confetti from the 100k celebration, over the whole screen; it's not part of the share image
const StyledConfetti = styled("canvas")({
  position: "fixed",
  inset: 0,
  width: "100%",
  height: "100%",
  pointerEvents: "none",
  zIndex: 1300,
});

const StyledControls = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: theme.spacing(1),
}));

interface StoryPlayerProps {
  recap: YearRecap.AsObject;
  slides: SlideId[];
  name: string;
}

/** Tap through the postcards like stories, and share whichever one is showing */
export default function StoryPlayer({ recap, slides, name }: StoryPlayerProps) {
  const { t } = useTranslation(YEAR_RECAP);
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const [isSharing, setIsSharing] = useState(false);
  const [shareError, setShareError] = useState(false);
  // the postcard whose invite link was copied, so the message goes away on the next one
  const [linkCopiedOn, setLinkCopiedOn] = useState<number | null>(null);
  const slideRef = useRef<HTMLDivElement>(null);
  const confettiRef = useRef<HTMLCanvasElement>(null);
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const isThanks = slides[index] === "thanks";
  // older app versions without the share sheet fall back to the system share
  const isNativeEmbed = useIsNativeEmbed();
  const appCanShare = useIsSupportedInApp("shareImage");
  const isInApp = isNativeEmbed && appCanShare;
  const logEvent = useLogEvent();
  const viewedSlides = useRef(new Set<SlideId>());

  // once per visit
  const hasLoggedOpen = useRef(false);
  useEffect(() => {
    if (hasLoggedOpen.current) return;
    hasLoggedOpen.current = true;
    logEvent("year_recap.opened", {
      year: recap.year,
      fell_off: !!recap.lookback,
      personality: personalityKey(recap.personality),
      slides: slides.length,
    });
  }, [recap, slides.length, logEvent]);

  // once per postcard, so the furthest one reached shows how far members get
  useEffect(() => {
    const slide = slides[index];
    if (viewedSlides.current.has(slide)) return;
    viewedSlides.current.add(slide);
    logEvent("year_recap.slide_viewed", { year: recap.year, slide, number: index + 1, total: slides.length });
  }, [index, slides, recap.year, logEvent]);

  const go = useCallback(
    (delta: number) => setIndex((current) => Math.min(Math.max(current + delta, 0), slides.length - 1)),
    [slides.length],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") go(1);
      if (event.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [go]);

  // the last postcard ends with a burst of couches from its middle
  useEffect(() => {
    const canvas = confettiRef.current;
    const slide = slideRef.current;
    if (!isThanks || reduceMotion || !canvas || !slide) return;
    const rect = slide.getBoundingClientRect();
    return startConfetti(canvas, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }, [isThanks, reduceMotion]);

  const isComeVisit =
    slides[index] === "cityCard" && recap.cityCard?.kind === YearRecapCityCardKind.YEAR_RECAP_CITY_CARD_KIND_COME_VISIT;
  // these postcards go out with the member's invite link
  const isInvite = slides[index] === "invite" || isComeVisit;

  /** Invites share the member's invite link; the others ask friends to tag us */
  const getShareText = async (inviteUrlRequest?: Promise<string>) => {
    if (!inviteUrlRequest) return t("player.share_text", { year: recap.year });
    let inviteUrl = process.env.NEXT_PUBLIC_BASE_URL;
    try {
      inviteUrl = await inviteUrlRequest;
    } catch (error) {
      // still worth sharing with a plain link to the site
      Sentry.captureException(error, { tags: { component: "yearRecap/StoryPlayer" } });
    }
    return isComeVisit
      ? t("city_card.come_visit.share_text", { place: recap.cityCard!.place!.name, invite_url: inviteUrl })
      : t("player.invite_share_text", { invite_url: inviteUrl });
  };

  const share = async () => {
    if (!slideRef.current) return;
    setIsSharing(true);
    setShareError(false);
    setLinkCopiedOn(null);
    const inviteUrlRequest = isInvite ? getInviteUrl() : undefined;
    // the app's share sheet only takes the image, so the invite link goes on the clipboard to paste with it
    const linkCopy = isInApp && inviteUrlRequest ? copyText(inviteUrlRequest) : Promise.resolve(false);
    try {
      const [dataUrl, text] = await Promise.all([postcardToPng(slideRef.current), getShareText(inviteUrlRequest)]);
      const method = await sharePostcard({
        dataUrl,
        fileName: t("player.share_file_name", { year: recap.year, postcard_number: index + 1 }),
        text,
        isInApp,
      });
      const linkCopied = await linkCopy;
      if (linkCopied) setLinkCopiedOn(index);
      logEvent("year_recap.shared", { year: recap.year, slide: slides[index], method, link_copied: linkCopied });
    } catch (error) {
      Sentry.captureException(error, { tags: { component: "yearRecap/StoryPlayer" } });
      setShareError(true);
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <StyledPlayer>
      <StyledTopBar>
        <StyledProgress
          role="group"
          aria-label={t("player.progress_label", { current_postcard: index + 1, total_postcards: slides.length })}
        >
          {slides.map((id, slideIndex) => (
            <StyledProgressStep
              key={id}
              type="button"
              isDone={slideIndex <= index}
              aria-label={t("player.go_to_postcard_button_a11y", {
                postcard_number: slideIndex + 1,
                total_postcards: slides.length,
              })}
              aria-current={slideIndex === index ? "step" : undefined}
              onClick={() => setIndex(slideIndex)}
            />
          ))}
        </StyledProgress>
        <IconButton
          aria-label={t("player.close_button_a11y")}
          onClick={() => {
            logEvent("year_recap.closed", { year: recap.year, slide: slides[index], number: index + 1 });
            router.push(dashboardRoute);
          }}
        >
          <CloseRounded />
        </IconButton>
      </StyledTopBar>

      <StyledStage
        // buttons on a postcard name themselves with data-cta
        onClick={(event) => {
          const cta = (event.target as Element).closest?.("[data-cta]")?.getAttribute("data-cta");
          if (cta) logEvent("year_recap.cta_tapped", { year: recap.year, slide: slides[index], cta });
        }}
      >
        <StyledTapZone
          type="button"
          sx={{ left: 0, width: "35%" }}
          aria-label={t("player.previous_button_a11y")}
          onClick={() => go(-1)}
          disabled={index === 0}
        />
        <StyledTapZone
          type="button"
          sx={{ right: 0, width: "65%" }}
          aria-label={t("player.next_button_a11y")}
          onClick={() => go(1)}
          disabled={index === slides.length - 1}
        />
        <Slide ref={slideRef} id={slides[index]} recap={recap} name={name} />
      </StyledStage>

      <StyledControls>
        <IconButton aria-label={t("player.previous_button_a11y")} onClick={() => go(-1)} disabled={index === 0}>
          <ChevronLeftRounded />
        </IconButton>
        {/* action cards are for the member, not for sharing */}
        <Button
          sx={{ visibility: isShareable(slides[index], recap) ? undefined : "hidden" }}
          variant="contained"
          startIcon={<ShareRounded />}
          onClick={share}
          loading={isSharing}
          loadingPosition="start"
        >
          {isSharing
            ? t("player.sharing_message")
            : isInvite && !isInApp
              ? t("player.invite_share_button")
              : t("player.share_button")}
        </Button>
        <IconButton
          aria-label={t("player.next_button_a11y")}
          onClick={() => go(1)}
          disabled={index === slides.length - 1}
        >
          <ChevronRightRounded />
        </IconButton>
      </StyledControls>
      {shareError && <Alert severity="error">{t("player.share_error_message")}</Alert>}
      {linkCopiedOn === index && <Alert severity="success">{t("player.invite_link_copied_message")}</Alert>}
      <StyledConfetti ref={confettiRef} aria-hidden />
    </StyledPlayer>
  );
}
