import { Box, IconButton, Modal, styled, Typography } from "@mui/material";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, FlagIcon } from "components/Icons";
import { contentRefs } from "features/contentRefs";
import FlagButton from "features/FlagButton";
import { useTranslation } from "i18n";
import { PROFILE } from "i18n/namespaces";
import type { PhotoGalleryItem } from "proto/galleries_pb";
import { useCallback, useEffect, useRef, useState } from "react";

interface PhotoLightboxProps {
  photos: Array<PhotoGalleryItem.AsObject>;
  initialIndex: number;
  open: boolean;
  onClose: () => void;
  galleryOwnerId?: number;
}

const Backdrop = styled(Box)(({ theme }) => ({
  position: "fixed",
  inset: 0,
  backgroundColor: "var(--mui-palette-background-default)",
  display: "grid",
  gridTemplateRows: "auto minmax(0,1fr) auto",
  padding: theme.spacing(1.5),
  gap: theme.spacing(1.5),
  [theme.breakpoints.up("sm")]: { padding: theme.spacing(2, 3, 3), gap: theme.spacing(2) },
}));

const Controls = styled(Box)(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: theme.spacing(1),
  minWidth: 0,
}));

const NavButton = styled(IconButton)({
  width: 44,
  height: 44,
  backgroundColor: "var(--mui-palette-action-hover)",
  "&:hover": { backgroundColor: "var(--mui-palette-action-selected)" },
});

const ThumbnailStrip = styled(Box)(({ theme }) => ({
  display: "flex",
  gap: theme.spacing(1),
  overflowX: "auto",
  padding: theme.spacing(0.75),
}));

const Thumbnail = styled("button")(({ theme }) => ({
  flexShrink: 0,
  cursor: "pointer",
  padding: 0,
  border: 0,
  borderRadius: 12,
  width: 60,
  height: 44,
  overflow: "hidden",
  "& img": { width: "100%", height: "100%", objectFit: "cover" },
  "&[aria-current=true], &:focus-visible": { outline: "2px solid var(--mui-palette-primary-main)", outlineOffset: 3 },
  [theme.breakpoints.down("sm")]: { width: 44, height: 38 },
}));

export default function PhotoLightbox(props: PhotoLightboxProps) {
  const { photos, initialIndex, open, onClose, galleryOwnerId } = props;
  const { t } = useTranslation([PROFILE]);
  const [currentIndex, setCurrentIndex] = useState(initialIndex);

  useEffect(() => {
    setCurrentIndex(initialIndex);
  }, [initialIndex, open]);

  const handlePrevious = useCallback(() => {
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : photos.length - 1));
  }, [photos.length]);

  const handleNext = useCallback(() => {
    setCurrentIndex((prev) => (prev < photos.length - 1 ? prev + 1 : 0));
  }, [photos.length]);

  const selectedThumbnail = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) selectedThumbnail.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [open, currentIndex]);

  if (!open) return null;

  const currentPhoto = photos[currentIndex] ?? photos[0];
  if (!currentPhoto) return null;
  const showNavigation = photos.length > 1;

  return (
    <Modal open={open} onClose={onClose}>
      <Backdrop
        tabIndex={-1}
        onKeyDown={(event) => {
          if (!event.currentTarget.contains(event.target as Node)) return;
          if (event.key === "ArrowLeft") handlePrevious();
          if (event.key === "ArrowRight") handleNext();
        }}
        role="dialog"
        aria-modal="true"
        aria-label={t("gallery.photo_viewer_aria")}
      >
        <Controls sx={{ justifyContent: "space-between" }}>
          {galleryOwnerId && currentPhoto.itemId ? (
            <FlagButton
              contentRef={contentRefs.photo(currentPhoto)}
              authorUser={galleryOwnerId}
              renderButton={(onClick) => (
                <IconButton onClick={onClick} title={t("gallery.report_photo")} aria-label={t("gallery.report_photo")}>
                  <FlagIcon />
                </IconButton>
              )}
            />
          ) : null}
          <NavButton onClick={onClose} aria-label={t("gallery.close_viewer")} sx={{ marginInlineStart: "auto" }}>
            <CloseIcon />
          </NavButton>
        </Controls>
        <Box sx={{ display: "grid", placeItems: "center", minHeight: 0, gridTemplateRows: "100%" }} onClick={onClose}>
          <Box
            component="img"
            src={currentPhoto.fullUrl}
            alt={currentPhoto.caption || t("gallery.photo_item_a11y")}
            sx={{ maxWidth: "100%", maxHeight: "100%", borderRadius: "16px" }}
            onClick={(event) => event.stopPropagation()}
          />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Controls aria-live="polite" sx={{ mb: showNavigation ? 1 : 0 }}>
            {currentPhoto.caption && (
              <Typography sx={{ fontWeight: 500, overflowWrap: "anywhere", maxHeight: "12dvh", overflowY: "auto" }}>
                {currentPhoto.caption}
              </Typography>
            )}
            {showNavigation && (
              <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
                {t("gallery.photo_count", { current: currentIndex + 1, total: photos.length })}
              </Typography>
            )}
          </Controls>
          {showNavigation && (
            <Controls>
              <NavButton onClick={handlePrevious} aria-label={t("gallery.previous_photo")}>
                <ChevronLeftIcon />
              </NavButton>
              <ThumbnailStrip>
                {photos.map((photo, index) => (
                  <Thumbnail
                    key={photo.itemId}
                    ref={index === currentIndex ? selectedThumbnail : undefined}
                    aria-current={index === currentIndex}
                    onClick={() => setCurrentIndex(index)}
                  >
                    <img
                      loading="lazy"
                      src={photo.thumbnailUrl || photo.fullUrl}
                      alt={photo.caption || t("gallery.photo_count", { current: index + 1, total: photos.length })}
                    />
                  </Thumbnail>
                ))}
              </ThumbnailStrip>
              <NavButton onClick={handleNext} aria-label={t("gallery.next_photo")}>
                <ChevronRightIcon />
              </NavButton>
            </Controls>
          )}
        </Box>
      </Backdrop>
    </Modal>
  );
}
