"""
The text of every email block makes it into both the plaintext and HTML renderings,
so that tests of specific emails can check the plaintext rendering only.
"""

from datetime import UTC

from markupsafe import Markup

from couchers.email.blocks import (
    ActionBlock,
    ActionPairBlock,
    EmailBlock,
    EmailFooter,
    ParaBlock,
    QuoteBlock,
    UserBlock,
    UserInfo,
)
from couchers.email.rendering import render_html_body, render_plaintext_body
from couchers.i18n import LocalizationContext


def _render_block(block: EmailBlock) -> tuple[str, str]:
    """Renders an email consisting of a single block, returning its plaintext and HTML bodies."""
    loc_context = LocalizationContext(locale="en", timezone=UTC)
    footer = EmailFooter(unsubscribe_info=None)
    plain = render_plaintext_body(blocks=[block], footer=footer, loc_context=loc_context)
    html = render_html_body(subject="Subject", preview=None, blocks=[block], footer=footer, loc_context=loc_context)
    return plain, html


def test_render_para_block():
    plain, html = _render_block(ParaBlock(text="Plain paragraph"))
    assert "Plain paragraph" in plain
    assert "Plain paragraph" in html

    plain, html = _render_block(ParaBlock(text=Markup("Paragraph with <b>bold</b> markup")))
    assert "Paragraph with bold markup" in plain
    assert "Paragraph with <b>bold</b> markup" in html


def test_render_user_block():
    plain, html = _render_block(
        UserBlock(
            info=UserInfo(
                name="Bob",
                age=30,
                city="Berlin, Germany",
                avatar_url="https://example.com/avatar.png",
                profile_url="https://example.com/user/bob",
            ),
            comment="User comment",
        )
    )
    assert "Bob" in plain
    assert "Bob" in html
    assert "Berlin, Germany" in plain
    assert "Berlin, Germany" in html
    assert "User comment" in plain
    assert "User comment" in html
    # Images are HTML-only
    assert "https://example.com/avatar.png" in html


def test_render_quote_block():
    plain, html = _render_block(QuoteBlock(text="Quoted message", markdown=False))
    assert "Quoted message" in plain
    assert "Quoted message" in html

    plain, html = _render_block(QuoteBlock(text="Quoted **markdown** message", markdown=True))
    assert "Quoted **markdown** message" in plain
    assert "Quoted <strong>markdown</strong> message" in html


def test_render_action_block():
    plain, html = _render_block(ActionBlock(text="Single action", target_url="https://example.com/action"))
    assert "Single action" in plain
    assert "Single action" in html
    assert "https://example.com/action" in plain
    assert "https://example.com/action" in html


def test_render_action_pair_block():
    plain, html = _render_block(
        ActionPairBlock(
            primary_text="Primary action",
            primary_target_url="https://example.com/primary",
            secondary_text="Secondary action",
            secondary_target_url="https://example.com/secondary",
        )
    )
    assert "Primary action" in plain
    assert "Primary action" in html
    assert "https://example.com/primary" in plain
    assert "https://example.com/primary" in html
    assert "Secondary action" in plain
    assert "Secondary action" in html
    assert "https://example.com/secondary" in plain
    assert "https://example.com/secondary" in html
