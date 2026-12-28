import { ChevronLeft, ChevronRight } from "@mui/icons-material";
import { IconButton, styled, Typography } from "@mui/material";
import { useTranslation } from "i18n";
import { GLOBAL, SEARCH } from "i18n/namespaces";

import { ResultsRange } from "./hooks/useUserSearch";

interface PreviousNextPaginationProps {
  currentRange: ResultsRange;
  hasPreviousPage: boolean | undefined;
  hasNextPage: boolean | undefined;
  onPreviousClick: () => void;
  onNextClick: () => void;
  totalFilteredItems: number | undefined;
}

const Wrapper = styled("nav")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: theme.spacing(1),
  padding: theme.spacing(1, 0, 2),
}));

const PageButton = styled(IconButton)(() => ({
  width: 44,
  height: 44,
  border: "1px solid var(--mui-palette-primary-main)",
  color: "var(--mui-palette-primary-main)",

  "&.Mui-disabled": {
    borderColor: "var(--mui-palette-grey-200)",
  },
}));

/** Previous / next at the end of the list, with where this page sits in the results. */
const PreviousNextPagination = ({
  currentRange,
  hasPreviousPage,
  hasNextPage,
  onPreviousClick,
  onNextClick,
  totalFilteredItems,
}: PreviousNextPaginationProps) => {
  const { t } = useTranslation([GLOBAL, SEARCH]);

  const range = {
    first_result_number: currentRange.startIndex + 1,
    last_result_number: currentRange.endIndex,
  };

  return (
    <Wrapper aria-label={t("search:search_result.pagination_a11y")}>
      <PageButton aria-label={t("global:previous")} onClick={onPreviousClick} disabled={!hasPreviousPage}>
        <ChevronLeft />
      </PageButton>
      <Typography variant="body2">
        {totalFilteredItems
          ? t("search:search_result.page_position_message", { ...range, count: totalFilteredItems })
          : t("search:search_result.results_summary.page_range_message", range)}
      </Typography>
      <PageButton aria-label={t("global:next")} onClick={onNextClick} disabled={!hasNextPage}>
        <ChevronRight />
      </PageButton>
    </Wrapper>
  );
};

export default PreviousNextPagination;
