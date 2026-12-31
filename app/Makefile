# Makefile for build steps shared between app components
# Run 'make [command]' in app to execute the specified command
.SILENT:

# Don't leave behind truncated outputs that would look up-to-date.
.DELETE_ON_ERROR:

.PHONY: default
default: translation-stats

# Generate translation progress stats.
# Excludes admin and mod strings, which are internal-facing and mostly not translated.
LOCALES_FOLDERS := \
	backend/src/couchers/email/locales \
	backend/src/couchers/i18n/locales \
	backend/src/couchers/notifications/locales \
	mobile/i18n/locales \
	web/resources/locales \
	$(filter-out web/features/mod/locales,$(wildcard web/features/*/locales))
TRANSLATION_STATS_SCRIPT := scripts/translation_stats.py
TRANSLATION_STATS_FILE := web/i18n/translationStats.gen.json

.PHONY: translation-stats
translation-stats: ${TRANSLATION_STATS_FILE}

# Depend on the folders themselves too, to detect removed files.
${TRANSLATION_STATS_FILE}: ${TRANSLATION_STATS_SCRIPT} ${LOCALES_FOLDERS} $(wildcard $(addsuffix /*.json,${LOCALES_FOLDERS}))
	uv run ${TRANSLATION_STATS_SCRIPT} ${LOCALES_FOLDERS} > $@

.PHONY: clean
clean:
	rm -f ${TRANSLATION_STATS_FILE}
