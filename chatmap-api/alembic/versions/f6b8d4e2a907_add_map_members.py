"""Add the people of a map

A map can have people other than its owner, each with a role: admin,
validator or viewer (map_members). What each role can do is in
store.permissions.

Revision ID: f6b8d4e2a907
Revises: a6c2e9f4b1d8
Create Date: 2026-11-13 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = 'f6b8d4e2a907'
down_revision: Union[str, Sequence[str], None] = 'a6c2e9f4b1d8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'map_members',
        sa.Column('map_id', sa.String(), nullable=False),
        sa.Column('user_id', sa.String(), nullable=False),
        sa.Column('role', sa.String(), nullable=False),
        sa.Column('label', sa.String(), nullable=False, server_default=''),
        sa.Column('added_by', sa.String(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(['map_id'], ['maps.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('map_id', 'user_id'),
        sa.CheckConstraint("role IN ('admin', 'validator', 'viewer')", name='ck_map_members_role'),
    )
    op.create_index('ix_map_members_user_id', 'map_members', ['user_id'])


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index('ix_map_members_user_id', table_name='map_members')
    op.drop_table('map_members')
