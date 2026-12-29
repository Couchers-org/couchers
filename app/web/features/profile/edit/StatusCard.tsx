import { Box, styled, Typography } from "@mui/material";

interface StatusOption<T> {
  value: T;
  title: string;
  description: string;
}

interface StatusCardGroupProps<T> {
  title: string;
  options: StatusOption<T>[];
  selectedValue: T;
  onSelect: (value: T) => void;
}

const StatusCardContainer = styled("div")(({ theme }) => ({
  display: "grid",
  gridTemplateColumns: "repeat(3,minmax(0,1fr))",
  gap: theme.spacing(1.5),
  marginTop: theme.spacing(1.5),
  [theme.breakpoints.down("sm")]: { gridTemplateColumns: "1fr", gap: theme.spacing(1) },
}));

const StatusCard = styled("button")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing(0.75),
  textAlign: "start",
  cursor: "pointer",
  padding: theme.spacing(1.75),
  borderRadius: 16,
  font: "inherit",
  color: "var(--mui-palette-text-primary)",
  background: "transparent",
  border: "1px solid var(--mui-palette-divider)",
  "&:hover": { backgroundColor: "var(--mui-palette-action-hover)" },
  "&:focus-visible": { outline: "2px solid var(--mui-palette-primary-main)", outlineOffset: 3 },
  "&[aria-pressed=true]": {
    backgroundColor: "var(--mui-palette-action-selected)",
    borderColor: "var(--mui-palette-primary-main)",
    color: "var(--mui-palette-primary-main)",
  },
}));

const StatusTitle = styled("span")(({ theme }) => ({
  display: "flex",
  gap: theme.spacing(1),
  alignItems: "center",
  fontWeight: 500,
  fontSize: ".9375rem",
  "&::before": {
    content: '""',
    width: 16,
    height: 16,
    borderRadius: "50%",
    flexShrink: 0,
    boxSizing: "border-box",
    border: "1px solid var(--mui-palette-text-secondary)",
  },
  "[aria-pressed=true] &::before": { border: "5px solid currentColor" },
}));

export default function StatusCardGroup<T extends string | number>({
  title,
  options,
  selectedValue,
  onSelect,
}: StatusCardGroupProps<T>) {
  return (
    <Box>
      <Typography variant="h3" gutterBottom>
        {title}
      </Typography>
      <StatusCardContainer>
        {options.map((option) => (
          <StatusCard
            key={option.value}
            type="button"
            aria-pressed={selectedValue === option.value}
            onClick={() => onSelect(option.value)}
          >
            <StatusTitle>{option.title}</StatusTitle>
            <Typography component="span" variant="body2" color="text.secondary">
              {option.description}
            </Typography>
          </StatusCard>
        ))}
      </StatusCardContainer>
    </Box>
  );
}
