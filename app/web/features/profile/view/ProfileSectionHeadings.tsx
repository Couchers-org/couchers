import { styled, Typography, TypographyProps } from "@mui/material";
import Markdown from "components/Markdown";

const StyledTitle = styled(Typography)(({ theme }) => ({
  // the font has Latin and Greek letters; other scripts fall back to Ubuntu
  fontFamily: '"Mansalva Full", Ubuntu, sans-serif',
  fontWeight: 400,
  fontSize: "1.875rem", // 30px
  lineHeight: 1.15,
  color: "var(--mui-palette-secondary-main)",
  // room under the tabs, as it is always the first thing in a tab
  margin: theme.spacing(3, 0, 1.5),
  [theme.breakpoints.up("md")]: {
    fontSize: "2.375rem", // 38px
    marginBottom: theme.spacing(2),
  },
}));

const StyledSubheading = styled(Typography)(({ theme }) => ({
  fontSize: "1.0625rem", // 17px
  fontWeight: 700,
  margin: theme.spacing(3, 0, 0.75),
}));

// spacing separates the parts of a section, not lines, so text sits close under its heading
const StyledText = styled(Markdown, { shouldForwardProp: (prop) => prop !== "large" })<{ large?: boolean }>(
  ({ large }) => ({
    "& .toastui-editor-contents :is(p, ul, ol, blockquote)": {
      fontSize: large ? "1.125rem" : "1rem", // 18px for the bio, 16px otherwise
      lineHeight: large ? 1.7 : 1.6,
      margin: 0,
    },
    // space between paragraphs only, so the first one sits right under its heading
    "& .toastui-editor-contents > * + *": { marginTop: "0.75em" },
  }),
);

/** A section's title, e.g. "Who is Sophie?", in the logo's handwritten font. */
export function ProfileSectionTitle(props: TypographyProps) {
  return <StyledTitle variant="h2" {...props} />;
}

/** A heading within a section, e.g. "What I do in my free time". */
export function ProfileSubheading(props: TypographyProps) {
  return <StyledSubheading variant="h3" {...props} />;
}

/** The member's own text in a section, e.g. their bio (large) or house rules. */
export function ProfileText(props: { source: string; large?: boolean }) {
  return <StyledText {...props} />;
}

// longer than this and text side by side becomes a tall, narrow column
const SIDE_BY_SIDE_MAX_LENGTH = 300;

const StyledTextSections = styled("div", { shouldForwardProp: (prop) => prop !== "sideBySide" })<{
  sideBySide: boolean;
}>(({ theme, sideBySide }) => ({
  display: "grid",
  gridTemplateColumns: sideBySide ? "repeat(auto-fit, minmax(240px, 1fr))" : "1fr",
  columnGap: theme.spacing(4),
}));

export type ProfileTextSection = { heading: string; source?: string };

/**
 * The member's text sections, each under its sub-heading. Short ones sit side by side on wider screens;
 * if any is long, they all take the full width, one under the other.
 */
export function ProfileTextSections({ sections }: { sections: ProfileTextSection[] }) {
  const written = sections.filter((section): section is Required<ProfileTextSection> => !!section.source);
  if (!written.length) return null;
  const sideBySide = written.length > 1 && written.every(({ source }) => source.length <= SIDE_BY_SIDE_MAX_LENGTH);

  return (
    <StyledTextSections sideBySide={sideBySide}>
      {written.map(({ heading, source }) => (
        <div key={heading}>
          <ProfileSubheading>{heading}</ProfileSubheading>
          <ProfileText source={source} />
        </div>
      ))}
    </StyledTextSections>
  );
}
