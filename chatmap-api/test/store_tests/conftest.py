from contextlib import ExitStack
from unittest.mock import patch

import pytest

# The stores that tell the role of a person in a map
_ASK_ROLES = (
    "store.permissions", "store.map_keys_store", "store.message_suggestions_store", "store.point_tags_store",
)


@pytest.fixture
def owners_only():
    """A map has only its owner: what the other roles can do is tested in test_permissions."""
    def owner_only(db, map_obj, user_id):
        return "owner" if map_obj.owner_id == user_id else None

    with ExitStack() as stack:
        for module in _ASK_ROLES:
            stack.enter_context(patch(f"{module}.role_of", side_effect=owner_only))
        yield
