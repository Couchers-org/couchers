import { Box, styled } from "@mui/material";
import CircularProgress from "components/CircularProgress";
import { PhotosIcon } from "components/Icons";
import { useGallery } from "features/profile/hooks/useGallery";
import { useProfileUser } from "features/profile/hooks/useProfileUser";
import { useTranslation } from "i18n";
import { PROFILE } from "i18n/namespaces";
import { useState } from "react";

import PhotoLightbox from "./PhotoLightbox";

interface ProfilePhotoGalleryProps {
  galleryId: number;
}

const GalleryContainer = styled(Box)(({ theme }) => ({
  display: "grid",
  gap: 5,
  marginBottom: theme.spacing(2),
  height: "clamp(13rem, 24vw, 18.5rem)",
  borderRadius: 20,
  overflow: "hidden",
}));

const Thumbnail = styled("button")({
  position: "relative",
  display: "block",
  width: "100%",
  height: "100%",
  border: 0,
  padding: 0,
  cursor: "pointer",
  "&:focus-visible": { outline: "3px solid var(--mui-palette-primary-main)", outlineOffset: -4 },
  "& img": { width: "100%", height: "100%", objectFit: "cover", display: "block" },
  overflow: "hidden",
  "@media (prefers-reduced-motion:no-preference) and (hover:hover)": {
    "& img": { transition: "transform 320ms ease" },
    "&:hover img": { transform: "scale(1.022)" },
  },
});

const LoadingContainer = styled(Box)(({ theme }) => ({
  display: "flex",
  justifyContent: "center",
  padding: theme.spacing(3),
}));

const ThumbnailContainer = styled(Box)({
  position: "relative",
  minWidth: 0,
  minHeight: 0,
});

const PhotoCount = styled("span")({
  display: "flex",
  gap: 6,
  alignItems: "center",
  position: "absolute",
  bottom: 10,
  "@media(max-width:360px)": { fontSize: ".7rem", padding: "4px 5px", gap: 3, insetInlineEnd: 4 },
  insetInlineEnd: 10,
  padding: "5px 10px",
  borderRadius: 24,
  fontWeight: 500,
  fontSize: ".8125rem",
  color: "var(--mui-palette-text-primary)",
  backgroundColor: "var(--mui-palette-background-paper)",
});

export default function ProfilePhotoGallery({ galleryId }: ProfilePhotoGalleryProps) {
  const { t } = useTranslation([PROFILE]);
  const { data: gallery, isLoading } = useGallery(galleryId);
  const profileUser = useProfileUser();
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [selectedPhotoIndex, setSelectedPhotoIndex] = useState(0);

  if (isLoading) {
    return (
      <LoadingContainer>
        <CircularProgress />
      </LoadingContainer>
    );
  }

  if (!gallery || !gallery.photosList || gallery.photosList.length === 0) {
    return null;
  }

  const handlePhotoClick = (index: number) => {
    setSelectedPhotoIndex(index);
    setLightboxOpen(true);
  };

  const handleCloseLightbox = () => {
    setLightboxOpen(false);
  };

  const count = gallery.photosList.length;

  return (
    <>
      <GalleryContainer
        role="group"
        aria-label={t("profile:heading.photos_section")}
        sx={{
          gridTemplateColumns: count === 1 ? "1fr" : count === 2 ? "1fr 1fr" : "2fr 1fr",
          gridTemplateRows: count > 2 ? "1fr 1fr" : "1fr",
        }}
      >
        {gallery.photosList.slice(0, 3).map((photo, index) => (
          <ThumbnailContainer key={photo.itemId} sx={index === 0 && count > 2 ? { gridRow: "span 2" } : undefined}>
            <Thumbnail
              type="button"
              onClick={() => handlePhotoClick(index)}
              aria-label={photo.caption || t("gallery.photo_count", { current: index + 1, total: count })}
            >
              <img
                src={index === 0 ? photo.fullUrl : photo.thumbnailUrl || photo.fullUrl}
                alt={photo.caption || ""}
                loading="lazy"
              />
              {index === Math.min(2, count - 1) && (
                <PhotoCount>
                  <PhotosIcon sx={{ fontSize: 16 }} />
                  {t("photos", { count })}
                </PhotoCount>
              )}
            </Thumbnail>
          </ThumbnailContainer>
        ))}
      </GalleryContainer>

      <PhotoLightbox
        photos={gallery.photosList}
        initialIndex={selectedPhotoIndex}
        open={lightboxOpen}
        onClose={handleCloseLightbox}
        galleryOwnerId={profileUser.userId}
      />
    </>
  );
}
