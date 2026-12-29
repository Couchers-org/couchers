import { Check, Close, HelpOutlineOutlined } from "@mui/icons-material";
import { styled } from "@mui/material";
import { useTranslation } from "i18n";
import { PROFILE } from "i18n/namespaces";
import { ReactNode, useId } from "react";

import { ProfileFactBox, ProfileFactBoxTitle, ProfileFactRows } from "./ProfileFactBox";

/** A row's answer: yes, no, a text answer, or not answered yet. */
export type HomeAnswer =
  | { kind: "yes"; text: string }
  | { kind: "no"; text: string }
  | { kind: "text"; text: string }
  | { kind: "unanswered" };

// question on the left, answer on the right, so the answers can be scanned down one side
// the icon sits in the dt, as a dl's row may only hold dt and dd
const StyledRow = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1.25),
  "& dt": {
    flex: 1,
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1),
    color: "var(--mui-palette-text-secondary)",
  },
  "& dt > svg": { flexShrink: 0, fontSize: 16, color: "var(--mui-palette-primary-main)" },
  "& dd": { maxWidth: "52%", textAlign: "end" },
}));

const StyledAnswer = styled("span")<{ muted?: boolean }>(({ theme, muted }) => ({
  display: "inline-flex",
  alignItems: "center",
  gap: theme.spacing(0.5),
  fontWeight: 500,
  color: muted ? "var(--mui-palette-text-secondary)" : "var(--mui-palette-text-primary)",
  "& svg": { fontSize: 16 },
}));

// "Ask me", greyed with a question mark, so an unanswered question reads as an invitation rather than a blank
const StyledAskMe = styled("span")(({ theme }) => ({
  display: "inline-flex",
  alignItems: "center",
  gap: theme.spacing(0.5),
  fontSize: "0.75rem", // 12px
  color: "var(--mui-palette-text-secondary)",
  "& svg": { fontSize: 14 },
}));

function Answer({ answer }: { answer: HomeAnswer }) {
  const { t } = useTranslation(PROFILE);
  switch (answer.kind) {
    case "yes":
      return (
        <StyledAnswer>
          <Check aria-hidden />
          {answer.text}
        </StyledAnswer>
      );
    case "no":
      return (
        <StyledAnswer muted>
          <Close aria-hidden />
          {answer.text}
        </StyledAnswer>
      );
    case "text":
      return <StyledAnswer>{answer.text}</StyledAnswer>;
    case "unanswered":
      return (
        <StyledAskMe>
          <HelpOutlineOutlined aria-hidden />
          {t("info_unanswered")}
        </StyledAskMe>
      );
  }
}

export type HomeAnswerRow = { icon: ReactNode; label: string; answer: HomeAnswer };

/** "Hosting preferences" or "My home": every question with its answer, one per row. */
export default function HomeAnswerList({ title, rows }: { title: string; rows: HomeAnswerRow[] }) {
  const titleId = useId();
  return (
    <ProfileFactBox aria-labelledby={titleId}>
      <ProfileFactBoxTitle id={titleId}>{title}</ProfileFactBoxTitle>
      <ProfileFactRows>
        {rows.map(({ icon, label, answer }) => (
          <StyledRow key={label}>
            <dt>
              {icon}
              {label}
            </dt>
            <dd>
              <Answer answer={answer} />
            </dd>
          </StyledRow>
        ))}
      </ProfileFactRows>
    </ProfileFactBox>
  );
}
