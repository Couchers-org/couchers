"""
Renders blocks-based emails to HTML or plaintext emails for a locale.
"""

import re
from dataclasses import asdict, dataclass
from email.headerregistry import Address
from functools import cache
from pathlib import Path
from typing import Any

from markupsafe import Markup

from couchers.config import config
from couchers.email.blocks import (
    ActionBlock,
    ActionPairBlock,
    EmailBase,
    EmailBlock,
    EmailFooter,
    InfoBlock,
    ParaBlock,
    QuoteBlock,
    UserBlock,
)
from couchers.email.locales import get_emails_i18next
from couchers.email.smtp import embed_html_relative_images
from couchers.i18n import LocalizationContext
from couchers.i18n.i18next import SubstitutionDict, full_string_key
from couchers.markup import html_mailto_link, html_to_plaintext, markdown_to_html
from couchers.proto.internal import jobs_pb2
from couchers.templating import Jinja2Template

template_folder = Path(__file__).parent.parent.parent.parent / "templates" / "v2"


@dataclass(kw_only=True, slots=True)
class RenderedEmail:
    subject: str
    body_plaintext: str
    body_html: str
    html_image_parts: list[jobs_pb2.EmailPart]


def render_email(
    email: EmailBase, footer: EmailFooter, loc_context: LocalizationContext, *, embed_images: bool = True
) -> RenderedEmail:
    """Renders an EmailBase object to subject and body strings."""
    subject = email.get_subject_line(loc_context)
    preview = email.get_preview_line(loc_context)
    body_blocks = email.get_body_blocks(loc_context)

    body_plaintext = render_plaintext_body(blocks=body_blocks, footer=footer, loc_context=loc_context)
    body_html = render_html_body(
        subject=subject, preview=preview, blocks=body_blocks, footer=footer, loc_context=loc_context
    )

    related_parts: list[jobs_pb2.EmailPart] = []
    if embed_images:
        content_id_domain = Address(addr_spec=config.NOTIFICATION_EMAIL_ADDRESS).domain
        body_html, related_parts = embed_html_relative_images(
            body_html, base_dir=template_folder, content_id_domain=content_id_domain
        )

    return RenderedEmail(
        subject=subject, body_plaintext=body_plaintext, body_html=body_html, html_image_parts=related_parts
    )


def render_plaintext_body(*, blocks: list[EmailBlock], footer: EmailFooter, loc_context: LocalizationContext) -> str:
    """Renders the body of an email as plaintext."""
    concat: list[str] = []

    for block_index, block in enumerate(blocks):
        if block_index > 0:
            concat.append("\n\n")

        match block:
            case ParaBlock() | InfoBlock():
                concat.append(_to_plaintext(block.text))
            case UserBlock():
                line = loc_context.localize_string(
                    "plaintext_formats.user",
                    i18next=get_emails_i18next(),
                    substitutions={"name": block.info.name, "age": str(block.info.age), "city": block.info.city},
                )
                concat.append(line)
                if block.comment:
                    concat.append("\n")
                    concat.append(_to_plaintext(block.comment))
            case QuoteBlock():
                for line in block.text.splitlines():
                    concat.append(f"> {line}")
            case ActionBlock():
                concat.append(_plaintext_action_line(block.text, block.target_url, loc_context))
            case ActionPairBlock():
                concat.append(_plaintext_action_line(block.primary_text, block.primary_target_url, loc_context))
                concat.append("\n")
                concat.append(_plaintext_action_line(block.secondary_text, block.secondary_target_url, loc_context))
            case _:
                raise TypeError(f"Unexpected email block type: {block.__class__}")

    concat.append("\n\n")

    footer_template = Jinja2Template(
        source=(template_folder / "_footer.txt").read_text(encoding="utf8").strip(), html=False
    )
    footer_template_args = _get_footer_template_args(footer, loc_context)
    concat.append(footer_template.render(footer_template_args))

    return "".join(concat)


def _plaintext_action_line(text: str, target_url: str, loc_context: LocalizationContext) -> str:
    return loc_context.localize_string(
        "plaintext_formats.action",
        i18next=get_emails_i18next(),
        substitutions={"text": text, "url": target_url},
    )


def _to_plaintext(text: str | Markup) -> str:
    """
    Converts any markup in its plaintext equivalent, allowing reuse of translations that have span-level markup
    like <b> when formatting as plaintext email bodies.
    """
    if isinstance(text, Markup):
        return html_to_plaintext(text)
    else:
        return text


def _get_footer_template_args(footer: EmailFooter, loc_context: LocalizationContext) -> dict[str, Any]:
    i18n = get_emails_i18next()

    def localize(key: str, substitutions: SubstitutionDict | None = None) -> Markup:
        key = full_string_key(key, relative_base="generic.footer")
        return i18n.localize_with_markup(key, loc_context.locale_list, substitutions)

    args: dict[str, Any] = {
        "received_because": localize(".received_because"),
        "contact_support": localize(".contact_support", {"email_link": html_mailto_link("support@couchers.org")}),
        "copyright_year": footer.copyright_year,
        "donate_link": localize(".donate_link"),
        "volunteer_link": localize(".volunteer_link"),
        "blog_link": localize(".blog_link"),
        "nonprofit_note": localize(".nonprofit_note"),
        "is_critical": footer.unsubscribe_info is None,
    }

    if unsubscribe_info := footer.unsubscribe_info:
        # TODO(#7420): Localize "Turn off emails for: " text, avoiding string concatenations.
        args.update(
            {
                "notification_settings_link": localize(".notification_settings_link"),
                "manage_notifications_url": unsubscribe_info.manage_notifications_url,
                "do_not_email_link": localize(".do_not_email_link"),
                "do_not_email_url": unsubscribe_info.do_not_email_url,
                "topic_action_description": unsubscribe_info.topic_action_link.text,
                "unsubscribe_topic_action_url": unsubscribe_info.topic_action_link.url,
            }
        )

        if topic_key_link := unsubscribe_info.topic_key_link:
            args["topic_key_description"] = topic_key_link.text
            args["unsubscribe_topic_key_url"] = topic_key_link.url
    else:
        args["security_email_note"] = localize(".security_email_note")

    return args


def render_html_body(
    *,
    subject: str,
    preview: str | None,
    blocks: list[EmailBlock],
    footer: EmailFooter,
    loc_context: LocalizationContext,
) -> str:
    """Renders the body of an email as HTML."""
    return HTMLRenderer.default().render(
        subject=subject, preview=preview, blocks=blocks, footer=footer, loc_context=loc_context
    )


# Matches a begin-block / end-block pair of comments in the html file containing template
_block_regex = re.compile(
    r"""
<!-- begin-block:(?P<name>[\w-]+) -->\s*
(?P<snippet>[\s\S]*?)
\s*<!-- end-block:(?P=name) -->
""".strip(),
    re.MULTILINE,
)


@dataclass
class HTMLRenderer:
    """Renders an email as HTML using template snippets for the header, footer and each block."""

    header_template: Jinja2Template
    footer_template: Jinja2Template
    para_block_template: Jinja2Template
    user_block_template: Jinja2Template
    quote_block_template: Jinja2Template
    info_block_template: Jinja2Template
    action_block_template: Jinja2Template
    action_pair_block_template: Jinja2Template

    def render(
        self,
        *,
        subject: str,
        preview: str | None,
        blocks: list[EmailBlock],
        footer: EmailFooter,
        loc_context: LocalizationContext,
    ) -> str:
        concats: list[str] = []

        # Render the header
        concats.append(
            self.header_template.render(
                {
                    "header_subject": subject,
                    "header_preview": preview or "",
                },
            )
        )

        # Render each block
        for block in blocks:
            match block:
                case ParaBlock():
                    concats.append(self.para_block_template.render(asdict(block)))
                case UserBlock():
                    concats.append(
                        self.user_block_template.render(
                            {
                                "name": block.info.name,
                                "age": block.info.age,
                                "city": block.info.city,
                                "profile_url": block.info.profile_url,
                                "avatar_url": block.info.avatar_url,
                                "comment": block.comment,
                            },
                        )
                    )
                case QuoteBlock():
                    args = {"text": Markup(markdown_to_html(block.text)) if block.markdown else block.text}
                    concats.append(self.quote_block_template.render(args))
                case InfoBlock():
                    concats.append(self.info_block_template.render(asdict(block)))
                case ActionBlock():
                    concats.append(self.action_block_template.render(asdict(block)))
                case ActionPairBlock():
                    concats.append(
                        self.action_pair_block_template.render(
                            {
                                "primary_text": block.primary_text,
                                "primary_url": block.primary_target_url,
                                "secondary_text": block.secondary_text,
                                "secondary_url": block.secondary_target_url,
                            },
                        )
                    )
                case _:
                    raise TypeError(f"Unexpected email block type: {block.__class__}")

        # Render the footer
        footer_template_args = _get_footer_template_args(footer, loc_context)
        concats.append(self.footer_template.render(footer_template_args))

        return "\n".join(concats)

    @cache
    @staticmethod
    def default() -> HTMLRenderer:
        template = (template_folder / "generated_html" / "blocks.html").read_text(encoding="utf8")
        return HTMLRenderer.from_template(template)

    @staticmethod
    def from_template(template: str) -> HTMLRenderer:
        section_matches = list(_block_regex.finditer(template))

        header_template = template[: section_matches[0].start()]
        footer_template = template[section_matches[-1].end() :]
        block_templates = {match.group("name"): match.group("snippet") for match in section_matches}

        return HTMLRenderer(
            header_template=Jinja2Template(source=header_template, html=True),
            footer_template=Jinja2Template(source=footer_template, html=True),
            para_block_template=Jinja2Template(source=block_templates["para"], html=True),
            user_block_template=Jinja2Template(source=block_templates["user"], html=True),
            quote_block_template=Jinja2Template(source=block_templates["quote"], html=True),
            info_block_template=Jinja2Template(source=block_templates["info"], html=True),
            action_block_template=Jinja2Template(source=block_templates["action"], html=True),
            action_pair_block_template=Jinja2Template(source=block_templates["action-pair"], html=True),
        )
