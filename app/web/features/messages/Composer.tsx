import { ArrowUpwardRounded } from "@mui/icons-material";
import { styled } from "@mui/material";
import Button from "components/Button";
import { useTranslation } from "i18n";
import { GLOBAL } from "i18n/namespaces";

export const Composer = styled("div")({
  maxWidth: 880,
  margin: "8px auto 0",
  borderRadius: 28,
  display: "flex",
  gap: 10,
  padding: "7px 8px 7px 17px",
  alignItems: "center",
  backgroundColor: "var(--mui-palette-background-paper)",
  boxShadow: "0 4px 16px #12141609,0 1px 3px #12141608",
  border: "1px solid var(--mui-palette-divider)",
  "&:focus-within": { borderColor: "var(--mui-palette-primary-main)" },
  "& .MuiOutlinedInput-root": { paddingInline: 0, boxShadow: "none", backgroundColor: "transparent" },
  "& fieldset": { border: 0 },
  "& .MuiFormHelperText-root": { margin: 0 },
});

export function SendButton({ loading, disabled }: { loading: boolean; disabled: boolean }) {
  const { t } = useTranslation(GLOBAL);
  return (
    <Button
      type="submit"
      title={t("send")}
      aria-label={t("send")}
      loading={loading}
      disabled={disabled}
      sx={{ minWidth: 38, width: 38, height: 38, minHeight: 38, p: 0, flexShrink: 0 }}
    >
      <ArrowUpwardRounded fontSize="small" />
    </Button>
  );
}
