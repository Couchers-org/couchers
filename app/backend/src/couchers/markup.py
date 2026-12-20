import re
from html.parser import HTMLParser
from urllib.parse import urlencode

from markdown_it import MarkdownIt
from markdown_it.rules_inline import StateInline
from markupsafe import Markup, escape

_BR_TAG_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)


def _br_tag_rule(state: StateInline, silent: bool) -> bool:
    """
    Processes inline text for <br> tags to preserve them as line breaks,
    since our MarkdownIt is otherwise configured to escape html tags.
    """
    # match is anchored at state.pos, so the tag must start there.
    # posMax bounds it to the current inline block.
    match = _BR_TAG_RE.match(state.src, state.pos, state.posMax)
    if not match:
        return False
    if not silent:
        state.push("hardbreak", "br", 0)
    state.pos = match.end()
    return True


# Markdown config should match frontend's MarkdownNoSSR component,
# which strips all HTML except <br> tags.
_markdown = MarkdownIt(
    "zero",  # Base configuration disables all features
    options_update={
        "typographer": True,  # Enable some language-neutral replacement + quotes beautification
        "breaks": True,  # Convert '\n' in paragraphs into <br>
    },
).enable(
    [
        "emphasis",  # Process *this* and _that_
        "heading",  # Headings (#, ##, ...)
        "hr",  # Horizontal rule
        "link",  # Process [link](<to> "stuff")
        "list",  # Lists
        "newline",  # Process '\n'
        "smartquotes",  # Convert straight quotation marks to typographic ones
    ]
)
_markdown.inline.ruler.before("newline", "br_tag", _br_tag_rule)


def markdown_to_html(text: str) -> Markup:
    return Markup(_markdown.render(text))


def markdown_to_plaintext(text: str) -> str:
    """
    Renders a plaintext version of Markdown with markup stripped and entities converted.
    Use only for user-friendly display in plaintext-only contexts, never for sanitization,
    as the resulting string may not be markup-safe.
    """
    return html_to_plaintext(markdown_to_html(text))


def html_to_plaintext(html: str | Markup) -> str:
    """
    Renders a plaintext version of HTML by extracting inner HTML and converting entities+newlines.
    Use only for user-friendly display in plaintext-only contexts, never for sanitization,
    as the resulting string may not be markup-safe.
    """

    if isinstance(html, Markup):
        html = str(html)

    converter = _HTMLToPlaintext()
    converter.feed(html)
    converter.close()
    return converter.plaintext


_BLOCK_TAGS = frozenset({"p", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "blockquote"})


class _HTMLToPlaintext(HTMLParser):
    """
    Converts HTML to plaintext. Use only for user-friendly display in plaintext-only contexts, never for sanitization,
    as the resulting string may not be markup-safe.

    Separate block elements with double blank lines.
    Converts (nested) lists to markdown-like plaintext.
    """

    def __init__(self) -> None:
        super().__init__()
        self._strs: list[str] = []
        self._pending_newlines = 0  # Newlines to emit before the next text
        self._lists: list[int | None] = []  # Stack of next ordinal for <ol>, None for <ul>
        # Whether nothing was written yet in the current container (the document or a list item)
        self._at_container_start = True

    @property
    def plaintext(self) -> str:
        return "".join(self._strs)

    def _write(self, text: str) -> None:
        if self._pending_newlines:
            self._strs.append("\n" * self._pending_newlines)
            self._pending_newlines = 0
            if self._lists:
                # Continuation of the current list item's content
                self._strs.append("  " * len(self._lists))
        self._strs.append(text)
        self._at_container_start = False

    def _start_block(self) -> None:
        # A block opening a container needs no separation: it starts the document or continues the item marker's line
        if not self._at_container_start:
            self._pending_newlines = max(self._pending_newlines, 2)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "br":
            # Deferred so that the next line gets the list item continuation indent
            self._pending_newlines += 1
        elif tag == "li":
            if self._lists:  # Otherwise malformed
                # The list marker itself is not indented at the level of list items
                ordinal = self._lists.pop()
                self._write("• " if ordinal is None else f"{ordinal}. ")
                self._lists.append(None if ordinal is None else ordinal + 1)
                self._at_container_start = True
        elif tag in {"ul", "ol"}:
            if self._lists:
                # Nested lists start on the line after their parent item's text
                self._pending_newlines = 1
            if tag == "ol":
                # Get the starting ordinal from the "start" attribute, defaulting to 1
                start = dict(attrs).get("start")
                self._lists.append(int(start) if start and start.isdigit() else 1)
            else:
                self._lists.append(None)
        elif tag in _BLOCK_TAGS:
            self._start_block()

    def handle_endtag(self, tag: str) -> None:
        # Block tag ends imply newline separators
        # Never lower the pending newlines, so that loose list items stay separated by a blank line
        if tag == "li":
            self._pending_newlines = max(self._pending_newlines, 1)
        elif tag in {"ul", "ol"}:
            if self._lists:
                self._lists.pop()
            if not self._lists:
                self._start_block()
        elif tag in _BLOCK_TAGS:
            self._start_block()

    def handle_data(self, data: str) -> None:
        # Escapes have already been unescaped. Newlines in html are meaningless.
        text = data.replace("\n", "")
        if text:
            self._write(text)


def html_mailto_link(email: str, subject: str | None = None) -> Markup:
    url = f"mailto:{email}"
    if subject:
        query = {"subject": subject}
        url += f"?{urlencode(query)}"
    return html_link(url, text=email)


def html_link(url: str, *, text: str | None = None) -> Markup:
    return Markup(f'<a href="{escape(url)}">{escape(text or url)}</a>')
