import { ContentCopyOutlined } from "@mui/icons-material";
import { Box, Tooltip } from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import IconButton from "components/IconButton";
import { useTranslation } from "i18n";
import { GLOBAL } from "i18n/namespaces";
import { ReactNode } from "react";
import useCopyToClipboard from "utils/useCopyToClipboard";

interface CopyButtonProps {
  text: string;
  label?: string;
  icon?: ReactNode;
  onCopy?: (succeeded: boolean) => void;
}

export default function CopyButton({
  text,
  label,
  icon = <ContentCopyOutlined sx={{ fontSize: 16 }} />,
  onCopy,
}: CopyButtonProps) {
  const { t } = useTranslation(GLOBAL);
  const { copy, status } = useCopyToClipboard();
  const a11yLabel = label ?? t("global:copy_button.a11y");

  const message =
    status === "copied"
      ? t("global:copy_button.copied_message")
      : status === "failed"
        ? t("global:copy_button.failed_message")
        : "";

  return (
    <>
      {/* the confirmation shows in the icon's own tooltip, above it, so it never covers the text beside it */}
      <Tooltip
        title={message || a11yLabel}
        placement="top"
        arrow
        {...(message && { open: true })}
        slotProps={{
          tooltip: { sx: status === "failed" ? { backgroundColor: "var(--mui-palette-error-main)" } : undefined },
        }}
      >
        <IconButton
          size="small"
          color="primary"
          aria-label={a11yLabel}
          onClick={async () => {
            const succeeded = await copy(text);
            onCopy?.(succeeded);
          }}
        >
          {icon}
        </IconButton>
      </Tooltip>
      {/* announced to screen readers, as a tooltip isn't */}
      <Box component="span" role="status" sx={visuallyHidden}>
        {message}
      </Box>
    </>
  );
}
