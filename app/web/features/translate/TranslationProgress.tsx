import TranslateIcon from "@mui/icons-material/Translate";
import { Box, Card, CardContent, Chip, Link, styled, Typography, useMediaQuery } from "@mui/material";
import { useTranslation } from "i18n";
import { allLanguages } from "i18n/allLanguages";
import { FORMAT_ONLY_LOCALES, LOCALE_AUTONYMS } from "i18n/locales";
import { GLOBAL } from "i18n/namespaces";
import { classifyTranslationStage, getTranslationProgress, TranslationStage } from "i18n/translations";
import React from "react";
import { translateJobURL } from "routes";
import { theme } from "theme";

const ProgressBar = styled(Box, {
  shouldForwardProp: (prop) => prop !== "percent" && prop !== "stage",
})<{ percent: number; stage: TranslationStage }>(({ theme, percent, stage }) => ({
  width: "100%",
  height: 8,
  backgroundColor: theme.palette.grey[200],
  borderRadius: 4,
  overflow: "hidden",
  position: "relative",
  "&::after": {
    content: '""',
    position: "absolute",
    top: 0,
    left: 0,
    height: "100%",
    width: `${percent}%`,
    backgroundColor:
      stage >= TranslationStage.AlmostDone
        ? theme.palette.success.main // Green
        : stage === TranslationStage.Midway
          ? "#FFC107" // Yellow (Material Design amber/yellow)
          : stage === TranslationStage.EarlyStage
            ? theme.palette.error.main // Red
            : theme.palette.grey[500], // Grey
    transition: "width 0.3s ease-in-out",
  },
}));

const LargeLanguageCard = styled(Card, {
  shouldForwardProp: (prop) => prop !== "stage",
})<{ stage: TranslationStage }>(({ theme, stage }) => ({
  width: "100%",
  transition: "transform 0.2s ease-in-out, box-shadow 0.2s ease-in-out",
  opacity: stage === TranslationStage.JustStarted ? 0.35 : stage === TranslationStage.EarlyStage ? 0.55 : 1,
  marginBottom: theme.spacing(2),

  "&:hover": {
    transform: "translateY(-1px)",
    boxShadow: theme.shadows[2],
  },
}));

const SmallLanguageCard = styled(Card, {
  shouldForwardProp: (prop) => prop !== "stage",
})<{ stage: TranslationStage }>(({ theme, stage }) => ({
  width: "100%",
  transition: "transform 0.2s ease-in-out, box-shadow 0.2s ease-in-out",
  opacity: stage === TranslationStage.JustStarted ? 0.35 : stage === TranslationStage.EarlyStage ? 0.55 : 1,
  marginBottom: theme.spacing(2),
}));

const getStatusColor = (stage: TranslationStage): "success" | "info" | "warning" | "error" | "default" => {
  if (stage >= TranslationStage.AlmostDone) return "success"; // Green
  if (stage === TranslationStage.Midway) return "warning"; // Orange/Yellow
  if (stage === TranslationStage.EarlyStage) return "error"; // Red
  return "default"; // Grey
};

const getStatusText = (stage: TranslationStage, t: (key: string) => string) => {
  if (stage === TranslationStage.Complete) return t("global:language_preference.translation_progress.complete");
  if (stage === TranslationStage.AlmostDone) return t("global:language_preference.translation_progress.almost_there");
  if (stage === TranslationStage.Midway) return t("global:language_preference.translation_progress.midway");
  if (stage === TranslationStage.EarlyStage) return t("global:language_preference.translation_progress.early_stage");
  return t("global:language_preference.translation_progress.just_started");
};

const StyledCardContent = styled(CardContent)(({ theme }) => ({
  padding: theme.spacing(1.5),
  display: "flex",
  alignItems: "center",
  "&:last-child": {
    paddingBottom: theme.spacing(1.5),
  },
}));

export default function TranslationProgress() {
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const { t } = useTranslation([GLOBAL]);

  // Show all translatable locales with any progress, sorted by completion percentage
  const availableLocales = allLanguages
    .filter((code) => !FORMAT_ONLY_LOCALES.includes(code))
    .map((code) => ({ code, progress: getTranslationProgress(code) }))
    .filter(({ progress }) => progress > 0)
    .sort((a, b) => b.progress - a.progress);

  return (
    <Box sx={{ p: 2 }}>
      <Box sx={{ mb: 3, display: "flex", alignItems: "center", gap: 1 }}>
        <TranslateIcon sx={{ fontSize: 28, color: "primary.main" }} />
        <Typography
          variant="h1"
          sx={{
            fontWeight: "bold",
          }}
        >
          {t("global:language_preference.translation_progress.title")}
        </Typography>
      </Box>
      <Box sx={{ mb: 3 }}>
        <Typography sx={{ mb: 2 }}>{t("global:language_preference.translation_progress.description")}</Typography>
        <Link
          href={translateJobURL}
          target="_blank"
          rel="noreferrer noopener"
          underline="hover"
          sx={{ fontWeight: "bold" }}
        >
          {t("global:language_preference.translation_progress.help_translate")} →
        </Link>
      </Box>
      <Box sx={{ mb: 3, p: 2, bgcolor: "grey.50", borderRadius: 2 }}>
        <Typography
          sx={{
            color: "text.secondary",
          }}
        >
          {t("global:language_preference.translation_progress.info_text")}
        </Typography>
      </Box>
      {availableLocales.map(({ code, progress }) => {
        const autonym = LOCALE_AUTONYMS[code];
        const stage = classifyTranslationStage(progress);
        const percent = Math.round(progress * 100);

        return (
          <React.Fragment key={code}>
            {isMobile && (
              <SmallLanguageCard stage={stage}>
                <StyledCardContent
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-start",
                  }}
                >
                  <Box
                    sx={{
                      display: "flex",
                      gap: 2,
                      alignItems: "center",
                      justifyContent: "space-between",
                      width: "100%",
                    }}
                  >
                    <Box sx={{ display: "flex", gap: 2, alignItems: "center" }}>
                      <Typography
                        variant="subtitle2"
                        sx={{
                          fontWeight: "bold",
                        }}
                      >
                        {autonym}
                      </Typography>
                    </Box>
                    <Chip
                      label={getStatusText(stage, t)}
                      size="small"
                      color={getStatusColor(stage)}
                      variant="outlined"
                      sx={{
                        ...(stage === TranslationStage.Midway && {
                          borderColor: "#FFC107",
                          color: "#F57C00",
                        }),
                      }}
                    />
                  </Box>
                  <Box
                    sx={{
                      display: "flex",
                      justifyContent: "space-between",
                      marginTop: 2,
                      width: "100%",
                    }}
                  >
                    <Typography
                      variant="h5"
                      sx={{
                        color: stage === TranslationStage.JustStarted ? "text.secondary" : "primary.main",
                        fontWeight: "bold",
                      }}
                    >
                      {percent}%
                    </Typography>
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      {code.toUpperCase()}
                    </Typography>
                  </Box>
                  <Box sx={{ flex: 1, width: "100%" }}>
                    <ProgressBar percent={percent} stage={stage} />
                  </Box>
                </StyledCardContent>
              </SmallLanguageCard>
            )}
            {!isMobile && (
              <LargeLanguageCard stage={stage}>
                <StyledCardContent>
                  <Box
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: 2,
                      width: "100%",
                    }}
                  >
                    <Typography
                      variant="subtitle1"
                      noWrap
                      sx={{
                        fontWeight: "bold",
                      }}
                    >
                      {autonym}
                    </Typography>
                    <Typography
                      variant="caption"
                      sx={{
                        color: "text.secondary",
                      }}
                    >
                      {code.toUpperCase()}
                    </Typography>

                    <Box sx={{ flex: 1, minWidth: 0 }} />

                    <Box
                      sx={{
                        display: "flex",
                        alignItems: "center",
                        gap: 2,
                        minWidth: 180,
                      }}
                    >
                      <Typography
                        variant="h5"
                        sx={{
                          color: stage === TranslationStage.JustStarted ? "text.secondary" : "primary.main",
                          fontWeight: "bold",
                        }}
                      >
                        {percent}%
                      </Typography>
                      <Chip
                        label={getStatusText(stage, t)}
                        size="small"
                        color={getStatusColor(stage)}
                        variant="outlined"
                        sx={{
                          ...(stage === TranslationStage.Midway && {
                            borderColor: "#FFC107",
                            color: "#F57C00",
                          }),
                        }}
                      />
                    </Box>

                    <Box sx={{ flex: 1, maxWidth: 200 }}>
                      <ProgressBar percent={percent} stage={stage} />
                    </Box>
                  </Box>
                </StyledCardContent>
              </LargeLanguageCard>
            )}
          </React.Fragment>
        );
      })}
    </Box>
  );
}
