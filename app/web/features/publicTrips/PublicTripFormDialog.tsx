import { styled, SwipeableDrawer } from "@mui/material";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "components/Dialog";
import { ReactNode } from "react";
import { theme } from "theme";
import useIsScreenSizeOrSmaller from "utils/useIsScreenSizeOrSmaller";

const StyledSheet = styled(SwipeableDrawer)(({ theme }) => ({
  "& .MuiDrawer-paper": {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    maxHeight: "90vh",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    backgroundColor: "var(--mui-palette-background-paper)",
    padding: theme.spacing(0, 2),
  },
}));

const Puller = styled("div")({
  width: 30,
  height: 6,
  backgroundColor: "var(--mui-palette-grey-300)",
  borderRadius: 3,
  margin: "8px auto",
  flexShrink: 0,
});

const SheetScrollContent = styled("div")({
  overflowY: "auto",
  flexGrow: 1,
  WebkitOverflowScrolling: "touch",
});

const SheetActionBar = styled("div")(({ theme }) => ({
  display: "flex",
  gap: theme.spacing(1),
  padding: theme.spacing(1.5, 0),
  paddingBottom: `calc(${theme.spacing(2)} + env(safe-area-inset-bottom, 0px) + var(--cookie-banner-height, 0px))`,
  borderTop: `1px solid ${theme.palette.divider}`,
  flexShrink: 0,
  "& > *": { flex: 1 },
}));

const SheetTitle = styled("h2")(({ theme }) => ({
  ...theme.typography.h2,
  margin: theme.spacing(1, 0, 2),
  flexShrink: 0,
}));

interface PublicTripFormDialogProps {
  open: boolean;
  onClose: () => void;
  titleId: string;
  title: string;
  children: ReactNode;
  // the cancel and submit buttons
  actions: ReactNode;
}

/** A public trip form: a bottom sheet on mobile, easier to reach and keyboard-friendly, and a dialog otherwise */
export default function PublicTripFormDialog({
  open,
  onClose,
  titleId,
  title,
  children,
  actions,
}: PublicTripFormDialogProps) {
  const isMobile = useIsScreenSizeOrSmaller("mobile");

  if (isMobile) {
    return (
      <StyledSheet
        anchor="bottom"
        open={open}
        onClose={onClose}
        onOpen={() => {}}
        disableSwipeToOpen
        slotProps={{ paper: { "aria-labelledby": titleId } }}
      >
        <Puller />
        <SheetTitle id={titleId}>{title}</SheetTitle>
        <SheetScrollContent>{children}</SheetScrollContent>
        <SheetActionBar>{actions}</SheetActionBar>
      </StyledSheet>
    );
  }

  return (
    <Dialog aria-labelledby={titleId} open={open} onClose={onClose}>
      <DialogTitle id={titleId} onClose={onClose}>
        {title}
      </DialogTitle>
      <DialogContent>{children}</DialogContent>
      <DialogActions sx={{ padding: theme.spacing(0, 3, 2) }}>{actions}</DialogActions>
    </Dialog>
  );
}
