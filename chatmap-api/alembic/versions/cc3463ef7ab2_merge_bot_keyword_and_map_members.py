"""Merge the bot keyword step and map members branches

Two branches were developed in parallel off e5a7c3b9d2f1: the bot keyword
step (f6a2b1c9d8e4) and the map members branch (b4d9e2f6a1c8, a6c2e9f4b1d8,
f6b8d4e2a907). This merges them so alembic has a single head.

Revision ID: cc3463ef7ab2
Revises: f6a2b1c9d8e4, f6b8d4e2a907
Create Date: 2026-12-12 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = 'cc3463ef7ab2'
down_revision: Union[str, Sequence[str], None] = ('f6a2b1c9d8e4', 'f6b8d4e2a907')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
