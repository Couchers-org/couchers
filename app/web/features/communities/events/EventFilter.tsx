import { Button, styled } from "@mui/material";

const EventFilter = styled(Button)({
  color: "var(--mui-palette-text-secondary)",
  "&[aria-pressed=true]": {
    color: "var(--mui-palette-primary-main)",
    backgroundColor: "var(--mui-palette-action-selected)",
  },
  border: "1px solid var(--mui-palette-divider)",
});

export default EventFilter;
