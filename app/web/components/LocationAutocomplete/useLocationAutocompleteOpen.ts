import { KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { GeocodeResult } from "utils/hooks";

import { MIN_SEARCH_LENGTH } from "./constants";

interface UseLocationAutocompleteOpenArgs {
  id: string;
  inputValue: string;
  options: GeocodeResult[] | undefined;
  query: (value: string) => void;
  isSubmitMode: boolean;
  searchSubmit: () => void;
  enableSubmitReopen?: boolean;
  freeTextForSubmit?: string;
  submitCount?: number;
  /**
   * Called when a form submit reopens the list (telemetry).
   */
  onSubmitReopen?: () => void;
}

/** Controlled open state for location autocomplete: reopens on Enter after blur and on form submit. */
export default function useLocationAutocompleteOpen({
  id,
  inputValue,
  options,
  query,
  isSubmitMode,
  searchSubmit,
  enableSubmitReopen = false,
  freeTextForSubmit = "",
  submitCount = 0,
  onSubmitReopen,
}: UseLocationAutocompleteOpenArgs) {
  const [isOpen, setIsOpen] = useState(false);
  // Ignore blur closes briefly so a forced reopen (e.g. clicking Submit) isn't undone.
  const ignoreCloseRef = useRef(false);
  const ignoreCloseTimeoutRef = useRef<number | undefined>(undefined);
  const lastHandledSubmitCount = useRef(0);

  const openAndKeepOpen = useCallback(() => {
    ignoreCloseRef.current = true;
    setIsOpen(true);
    document.getElementById(id)?.focus();
    window.clearTimeout(ignoreCloseTimeoutRef.current);
    ignoreCloseTimeoutRef.current = window.setTimeout(() => {
      ignoreCloseRef.current = false;
    }, 100);
  }, [id]);

  useEffect(
    () => () => {
      window.clearTimeout(ignoreCloseTimeoutRef.current);
    },
    [],
  );

  const closeIfAllowed = useCallback(() => {
    if (!ignoreCloseRef.current) {
      setIsOpen(false);
    }
  }, []);

  // Reopen on submit with free text, instead of a silent no-op.
  useEffect(() => {
    if (!enableSubmitReopen) return;
    if (submitCount <= lastHandledSubmitCount.current) return;
    lastHandledSubmitCount.current = submitCount;
    if (!freeTextForSubmit) return;
    openAndKeepOpen();
    onSubmitReopen?.();
  }, [enableSubmitReopen, submitCount, freeTextForSubmit, openAndKeepOpen, onSubmitReopen]);

  const handleEnterKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    // Stop the wrapping <form> from submitting; MUI still selects the highlighted option.
    e.preventDefault();
    // Submit mode: Enter triggers the search. MUI's freeSolo "createOption" is skipped here.
    if (isSubmitMode && !isOpen) {
      const trimmed = inputValue.trim();
      if (!trimmed) return;
      searchSubmit();
      setIsOpen(true);
      return;
    }
    // Typeahead mode: reopen (and re-query if hits were dropped) so Enter isn't a no-op.
    if (!isOpen) {
      const trimmed = inputValue.trim();
      if (trimmed.length >= MIN_SEARCH_LENGTH) {
        setIsOpen(true);
        if (!options?.length) {
          query(trimmed);
        }
      }
    }
  };

  return {
    isOpen,
    setIsOpen,
    openAndKeepOpen,
    closeIfAllowed,
    handleEnterKeyDown,
  };
}
