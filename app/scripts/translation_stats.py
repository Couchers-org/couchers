#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.14"
# dependencies = []
# ///
"""
Compute how many strings are translated into each locale, across one or more locales folders.

Each folder must contain an en.json, which defines the strings to be translated, next to one json file per locale.
Plural forms of a string count as a single string, which is translated if the locale has any non-empty form of it.

Usage:
  uv run app/scripts/translation_stats.py <locales folder>...

Prints a json document to stdout:
  { "strings": 1000, "translations": { "es": 800, "fr": 500 } }
"""

import argparse
import json
import re
import sys
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SOURCE_LOCALE = "en"

# i18next appends the CLDR plural category to the keys of pluralized strings.
PLURAL_SUFFIX_REGEX = re.compile(r"_(zero|one|two|few|many|other)$")


@dataclass(frozen=True)
class CommandLineArgs:
    locales_folders: list[Path]

    @staticmethod
    def parse(argv: list[str]) -> CommandLineArgs:
        parser = argparse.ArgumentParser(description="Compute translation statistics as json.")
        parser.add_argument(
            "locales_folders", nargs="+", type=Path, help="folders containing en.json and its translations"
        )
        return CommandLineArgs(locales_folders=parser.parse_args(argv).locales_folders)


def main(args: CommandLineArgs) -> None:
    string_count = 0
    translation_counts: Counter[str] = Counter()

    for folder in args.locales_folders:
        source_keys = get_string_keys(folder / f"{SOURCE_LOCALE}.json")
        string_count += len(source_keys)

        for path in folder.glob("*.json"):
            # File names use either pt_BR or pt-BR depending on the folder.
            locale = path.stem.replace("_", "-")
            if locale != SOURCE_LOCALE:
                # Ignore stale translations of strings that no longer exist in the source locale.
                translation_counts[locale] += len(source_keys & get_string_keys(path))

    print(json.dumps({"strings": string_count, "translations": dict(sorted(translation_counts.items()))}, indent=2))


def get_string_keys(json_path: Path) -> set[str]:
    """Returns the dotted keys of all non-empty strings in a locale file, without plural category suffixes."""
    keys: set[str] = set()

    def visit(node: dict[str, Any], prefix: str) -> None:
        for name, value in node.items():
            if isinstance(value, dict):
                visit(value, f"{prefix}{name}.")
            elif value:
                keys.add(prefix + PLURAL_SUFFIX_REGEX.sub("", name))

    visit(json.loads(json_path.read_text(encoding="utf-8")), "")
    return keys


if __name__ == "__main__":
    main(CommandLineArgs.parse(sys.argv[1:]))
