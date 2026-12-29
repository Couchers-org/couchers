import { Box, ImageList, ImageListItem, styled, useMediaQuery } from "@mui/material";
import CircularProgress from "components/CircularProgress";
import { contentRefs } from "features/contentRefs";
import FlagButton from "features/FlagButton";
import { useGallery } from "features/profile/hooks/useGallery";
import { useProfileUser } from "features/profile/hooks/useProfileUser";
import { useTranslation } from "i18n";
import { PROFILE } from "i18n/namespaces";
import { useState } from "react";
import { theme } from "theme";

import PhotoLightbox from "./PhotoLightbox";

interface ProfilePhotoGalleryProps {
  galleryId: number;
}

const GalleryContainer = styled(Box)(({ theme }) => ({
  marginTop: theme.spacing(2),
}));

const StyledImageList = styled(ImageList)(({ theme }) => ({
  width: "100%",
  margin: 0,
  // Override default MUI ImageList margins
  marginTop: "0 !important",
}));

const StyledImageListItem = styled(ImageListItem)(({ theme }) => ({
  cursor: "pointer",
  overflow: "hidden",
  borderRadius: 10,
  transition: "box-shadow 0.2s ease",
  "&:hover": {
    boxShadow: theme.shadows[4],
  },
  "& img": {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    display: "block",
  },
}));

const LoadingContainer = styled(Box)(({ theme }) => ({
  display: "flex",
  justifyContent: "center",
  padding: theme.spacing(3),
}));

const ThumbnailContainer = styled(Box)({
  position: "relative",
  width: "100%",
  height: "100%",
});

// tucked into the corner; white with a soft shadow so it shows on any photo, in light and dark mode alike
const FlagButtonWrapper = styled(Box)({
  position: "absolute",
  bottom: 2,
  right: 2,
  "& .MuiIconButton-root": {
    padding: 4,
    color: "var(--mui-palette-common-white)",
    filter: "drop-shadow(0 0 2px rgba(0, 0, 0, 0.6))",
  },
  "& svg": {
    fontSize: 16,
  },
});

export default function ProfilePhotoGallery({ galleryId }: ProfilePhotoGalleryProps) {
  const { t } = useTranslation([PROFILE]);
  const { data: gallery, isLoading } = useGallery(galleryId);
  const profileUser = useProfileUser();
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [selectedPhotoIndex, setSelectedPhotoIndex] = useState(0);
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));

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

  return (
    <GalleryContainer>
      <StyledImageList
        // a row of small thumbnails under the bio: 3 across on phones, 4 on bigger screens
        cols={isMobile ? 3 : 4}
        rowHeight={isMobile ? 96 : 120}
        gap={isMobile ? 6 : 8}
      >
        {gallery.photosList.map((photo, index) => (
          <StyledImageListItem
            key={photo.itemId}
            onClick={() => handlePhotoClick(index)}
            role="button"
            tabIndex={0}
            aria-label={
              photo.caption || `${t("profile:gallery.photo_item_a11y")} ${index + 1} of ${gallery.photosList.length}`
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handlePhotoClick(index);
              }
            }}
          >
            <ThumbnailContainer>
              <img src={photo.thumbnailUrl || photo.fullUrl} alt={photo.caption || ""} loading="lazy" />
              <FlagButtonWrapper
                onClick={(e) => {
                  e.stopPropagation();
                }}
                aria-label={t("profile:gallery.report_photo")}
              >
                <FlagButton contentRef={contentRefs.photo(photo)} authorUser={profileUser.userId} size="small" />
              </FlagButtonWrapper>
            </ThumbnailContainer>
          </StyledImageListItem>
        ))}
      </StyledImageList>

      <PhotoLightbox
        photos={gallery.photosList}
        initialIndex={selectedPhotoIndex}
        open={lightboxOpen}
        onClose={handleCloseLightbox}
        galleryOwnerId={profileUser.userId}
      />
    </GalleryContainer>
  );
}
