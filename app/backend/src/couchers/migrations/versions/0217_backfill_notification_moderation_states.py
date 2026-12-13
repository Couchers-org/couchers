"""Backfill moderation states on notifications about moderated content

Revision ID: 0217
Revises: 0216
"""

from alembic import op
from sqlalchemy import text

from couchers.proto import notification_data_pb2

revision = "0217"
down_revision = "0216"
branch_labels = None
depends_on = None

NUMERIC_KEY = "CASE WHEN n.key ~ '^[0-9]+$' THEN n.key::bigint END"


def upgrade() -> None:
    op.execute(f"""
        UPDATE notifications n
        SET moderation_state_id = hr.moderation_state_id
        FROM host_requests hr
        WHERE n.topic_action IN ('reference__reminder_hosted', 'reference__reminder_surfed')
          AND n.moderation_state_id IS NULL
          AND hr.id = {NUMERIC_KEY}
    """)

    op.execute(f"""
        UPDATE notifications n
        SET moderation_state_id = r.moderation_state_id
        FROM "references" r
        WHERE n.topic_action IN ('reference__receive_hosted', 'reference__receive_surfed')
          AND n.moderation_state_id IS NULL
          AND r.host_request_id = {NUMERIC_KEY}
          AND r.to_user_id = n.user_id
    """)

    op.execute(f"""
        UPDATE notifications n
        SET moderation_state_id = r.moderation_state_id
        FROM "references" r
        WHERE n.topic_action = 'reference__receive_friend'
          AND n.moderation_state_id IS NULL
          AND r.id = {NUMERIC_KEY}
          AND r.to_user_id = n.user_id
    """)

    op.execute(f"""
        UPDATE notifications n
        SET moderation_state_id = o.moderation_state_id
        FROM event_occurrences o
        WHERE n.topic_action IN (
            'event__create_approved',
            'event__create_any',
            'event__update',
            'event__cancel',
            'event__delete',
            'event__reminder'
          )
          AND n.moderation_state_id IS NULL
          AND o.id = {NUMERIC_KEY}
    """)

    op.execute(f"""
        UPDATE notifications n
        SET moderation_state_id = d.moderation_state_id
        FROM discussions d
        WHERE n.topic_action = 'discussion__create'
          AND n.moderation_state_id IS NULL
          AND d.id = {NUMERIC_KEY}
    """)

    # the same two users can have several friend requests over time, so take the latest one sent by then
    op.execute(f"""
        UPDATE notifications n
        SET moderation_state_id = f.moderation_state_id
        FROM friend_relationships f
        WHERE n.topic_action = 'friend_request__create'
          AND n.moderation_state_id IS NULL
          AND f.id = (
            SELECT f2.id
            FROM friend_relationships f2
            WHERE f2.from_user_id = {NUMERIC_KEY}
              AND f2.to_user_id = n.user_id
              AND f2.time_sent <= n.created
            ORDER BY f2.time_sent DESC
            LIMIT 1
          )
    """)

    op.execute(f"""
        UPDATE notifications n
        SET moderation_state_id = f.moderation_state_id
        FROM friend_relationships f
        WHERE n.topic_action = 'friend_request__accept'
          AND n.moderation_state_id IS NULL
          AND f.id = (
            SELECT f2.id
            FROM friend_relationships f2
            WHERE f2.from_user_id = n.user_id
              AND f2.to_user_id = {NUMERIC_KEY}
              AND f2.time_sent <= n.created
            ORDER BY f2.time_sent DESC
            LIMIT 1
          )
    """)

    # The keys of these notifications don't identify the moderated content (comments and replies are keyed by their
    # event or discussion, organizer invites by the parent event, and some old friend references have no key), so the
    # content is found from the notification data instead.
    conn = op.get_bind()
    rows = conn.execute(
        text("""
            SELECT id, topic_action::text, data
            FROM notifications
            WHERE moderation_state_id IS NULL
              AND topic_action IN (
                'event__comment',
                'discussion__comment',
                'thread__reply',
                'event__invite_organizer',
                'reference__receive_friend'
              )
        """)
    ).fetchall()

    comments = []
    replies = []
    occurrences = []
    friend_references = []
    for notification_id, topic_action, data in rows:
        data = bytes(data)
        if topic_action == "event__invite_organizer":
            event_id = notification_data_pb2.EventInviteOrganizer.FromString(data).event.event_id
            occurrences.append({"id": notification_id, "occurrence_id": event_id})
        elif topic_action == "reference__receive_friend":
            from_user_id = notification_data_pb2.ReferenceReceiveFriend.FromString(data).from_user.user_id
            friend_references.append({"id": notification_id, "from_user_id": from_user_id})
        else:
            message_type = {
                "event__comment": notification_data_pb2.EventComment,
                "discussion__comment": notification_data_pb2.DiscussionComment,
                "thread__reply": notification_data_pb2.ThreadReply,
            }[topic_action]
            # thread ids pack the database id with the depth: 1 for comments, 2 for replies
            database_id, depth = divmod(message_type.FromString(data).reply.thread_id, 10)
            if depth == 1:
                comments.append({"id": notification_id, "comment_id": database_id})
            elif depth == 2:
                replies.append({"id": notification_id, "reply_id": database_id})

    if comments:
        conn.execute(
            text("""
                UPDATE notifications n
                SET moderation_state_id = c.moderation_state_id
                FROM comments c
                WHERE n.id = :id AND c.id = :comment_id
            """),
            comments,
        )
    if replies:
        conn.execute(
            text("""
                UPDATE notifications n
                SET moderation_state_id = r.moderation_state_id
                FROM replies r
                WHERE n.id = :id AND r.id = :reply_id
            """),
            replies,
        )
    if occurrences:
        conn.execute(
            text("""
                UPDATE notifications n
                SET moderation_state_id = o.moderation_state_id
                FROM event_occurrences o
                WHERE n.id = :id AND o.id = :occurrence_id
            """),
            occurrences,
        )
    if friend_references:
        conn.execute(
            text("""
                UPDATE notifications n
                SET moderation_state_id = r.moderation_state_id
                FROM "references" r
                WHERE n.id = :id
                  AND r.reference_type = 'friend'
                  AND r.from_user_id = :from_user_id
                  AND r.to_user_id = n.user_id
            """),
            friend_references,
        )


def downgrade() -> None:
    # backfilled values can't be told apart from ones set when the notification was created, and leaving them is harmless
    pass
