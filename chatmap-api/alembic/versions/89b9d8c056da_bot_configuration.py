"""Link bot_configured_messages to bot_configuration

The keyword implementation keeps the activation keyword in the
bot_configuration table, one row per map. This migration creates
bot_configuration (with a unique map_id, since a map has at most one
configuration), backfills one row per map that already has messages
(taking the keyword from the old keyword row, if any), re-points
bot_configured_messages at the configuration, and drops the old keyword
rows, which no longer have a place to live.

Revision ID: 89b9d8c056da
Revises: f6b8d4e2a907
Create Date: 2026-12-13 00:00:00.000000

"""
import uuid
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '89b9d8c056da'
down_revision: Union[str, Sequence[str], None] = 'f6b8d4e2a907'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _old_map_id_fk(bind):
    row = bind.execute(sa.text(
        "SELECT conname FROM pg_constraint "
        "WHERE conrelid = 'bot_configured_messages'::regclass "
        "AND contype = 'f' AND confrelid = 'maps'::regclass"
    )).first()
    return row[0] if row else None


def upgrade() -> None:
    op.create_table(
        'bot_configuration',
        sa.Column('id', sa.String(), nullable=False),
        sa.Column('map_id', sa.String(), nullable=False),
        sa.Column('keyword', sa.String(), nullable=True),
        sa.ForeignKeyConstraint(['map_id'], ['maps.id'], name='bot_configuration_map_id_fkey', ondelete='CASCADE'),
        sa.UniqueConstraint('map_id', name='uq_bot_configuration_map_id'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_bot_configuration_id', 'bot_configuration', ['id'])

    bind = op.get_bind()
    # The bot_step cast to text, never the other way around: databases that
    # never ran the old keyword step migration do not have the 'keyword'
    # label in the enum, and comparing it would fail.
    map_ids = [row[0] for row in bind.execute(sa.text("SELECT DISTINCT map_id FROM bot_configured_messages")).all()]
    for map_id in map_ids:
        row = bind.execute(sa.text(
            "SELECT content FROM bot_configured_messages "
            "WHERE map_id = :map_id AND bot_step::text = 'keyword' LIMIT 1"
        ), {"map_id": map_id}).first()
        bind.execute(sa.text(
            "INSERT INTO bot_configuration (id, map_id, keyword) VALUES (:id, :map_id, :keyword)"
        ), {"id": str(uuid.uuid4()), "map_id": map_id, "keyword": row[0] if row else None})

    op.add_column('bot_configured_messages', sa.Column('bot_configuration_id', sa.String(), nullable=True))
    op.execute(sa.text(
        "UPDATE bot_configured_messages m SET bot_configuration_id = c.id "
        "FROM bot_configuration c WHERE c.map_id = m.map_id"
    ))
    op.execute(sa.text("DELETE FROM bot_configured_messages WHERE bot_step::text = 'keyword'"))

    old_fk = _old_map_id_fk(bind)
    if old_fk:
        op.drop_constraint(old_fk, 'bot_configured_messages', type_='foreignkey')
    op.drop_index('ix_bot_configured_messages_map_id', table_name='bot_configured_messages')
    op.drop_column('bot_configured_messages', 'map_id')

    op.create_foreign_key(
        'bot_configured_messages_bot_configuration_id_fkey',
        'bot_configured_messages', 'bot_configuration',
        ['bot_configuration_id'], ['id'], ondelete='CASCADE',
    )
    op.create_index('ix_bot_configured_messages_bot_configuration_id', 'bot_configured_messages', ['bot_configuration_id'])
    op.alter_column('bot_configured_messages', 'bot_configuration_id', nullable=False)


def downgrade() -> None:
    # Best effort: the original keyword message rows are recreated with new
    # ids, and their original ids are not recoverable.
    bind = op.get_bind()

    op.add_column('bot_configured_messages', sa.Column('map_id', sa.String(), nullable=True))

    # The keyword rows can only be recreated where the enum has the label,
    # which is only the case where the old keyword step migration ran.
    has_keyword_label = bind.execute(sa.text(
        "SELECT 1 FROM pg_enum e JOIN pg_type t ON e.enumtypid = t.oid "
        "WHERE t.typname = 'bot_step' AND e.enumlabel = 'keyword'"
    )).scalar() is not None
    configurations = bind.execute(sa.text(
        "SELECT id, map_id, keyword FROM bot_configuration WHERE keyword IS NOT NULL"
    )).all() if has_keyword_label else []
    for config_id, map_id, keyword in configurations:
        bind.execute(sa.text(
            "INSERT INTO bot_configured_messages "
            "(id, map_id, bot_configuration_id, bot_step, position, content, error_message, options) "
            "VALUES (:id, :map_id, :bot_configuration_id, 'keyword', NULL, :content, NULL, '[]'::jsonb)"
        ), {"id": str(uuid.uuid4()), "map_id": map_id, "bot_configuration_id": config_id, "content": keyword})

    op.execute(sa.text(
        "UPDATE bot_configured_messages m SET map_id = c.map_id "
        "FROM bot_configuration c WHERE c.id = m.bot_configuration_id"
    ))
    op.alter_column('bot_configured_messages', 'map_id', nullable=False)

    op.drop_index('ix_bot_configured_messages_bot_configuration_id', table_name='bot_configured_messages')
    op.drop_constraint('bot_configured_messages_bot_configuration_id_fkey', 'bot_configured_messages', type_='foreignkey')
    op.drop_column('bot_configured_messages', 'bot_configuration_id')

    op.create_foreign_key(
        'bot_configured_messages_map_id_fkey',
        'bot_configured_messages', 'maps',
        ['map_id'], ['id'], ondelete='CASCADE',
    )
    op.create_index('ix_bot_configured_messages_map_id', 'bot_configured_messages', ['map_id'])

    op.drop_constraint('uq_bot_configuration_map_id', 'bot_configuration', type_='unique')
    op.drop_index('ix_bot_configuration_id', table_name='bot_configuration')
    op.drop_table('bot_configuration')
