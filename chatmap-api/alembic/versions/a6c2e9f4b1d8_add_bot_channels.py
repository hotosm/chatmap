"""Add the channels the bot of a map works on

One row per channel: whatsapp, app. It starts empty: a map without rows has
only WhatsApp, which is how every bot worked before, so no map changes until
its owner saves the bot's configuration with its channels.

Revision ID: a6c2e9f4b1d8
Revises: e5a7c3b9d2f1
Create Date: 2026-11-24 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = 'a6c2e9f4b1d8'
down_revision: Union[str, Sequence[str], None] = 'e5a7c3b9d2f1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

bot_channel = postgresql.ENUM('whatsapp', 'app', name='bot_channel', create_type=False)


def upgrade() -> None:
    """Upgrade schema."""
    bot_channel.create(op.get_bind(), checkfirst=True)

    op.create_table(
        'bot_channels',
        sa.Column('map_id', sa.String(), nullable=False),
        sa.Column('channel', bot_channel, nullable=False),
        sa.ForeignKeyConstraint(['map_id'], ['maps.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('map_id', 'channel'),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table('bot_channels')
    bot_channel.drop(op.get_bind(), checkfirst=True)
