"""
The login of HOT (hotosm/login), asked for the account of an email when
someone is added to a map: ChatMap does not know emails. It is asked as the
person who adds, with their session.
"""
import logging

import httpx

from results.error import StoreUnavailable
from settings import HOT_LOGIN_URL

logger = logging.getLogger(__name__)

LOOKUP_TIMEOUT = 10


async def account_of(email: str, session: str | None) -> tuple[str, str | None] | None:
    """The HOT account of an email, (id, name or None), or None when it has none."""
    if not HOT_LOGIN_URL or not session:
        logger.error("Look up an account in the login of HOT needs HOT_LOGIN_URL and the session of who asks")
        raise StoreUnavailable
    try:
        async with httpx.AsyncClient(timeout=LOOKUP_TIMEOUT) as client:
            response = await client.get(
                f"{HOT_LOGIN_URL}/api/users/lookup", params={"email": email}, cookies={"hanko": session},
            )
        response.raise_for_status()
        found = response.json()
        if not isinstance(found, dict):
            raise TypeError
    except (httpx.HTTPError, ValueError, TypeError) as error:
        # Neither the email nor the answer go to the log: they say who someone is
        logger.error(f"Look up an account in the login of HOT failed with: {type(error).__name__}")
        raise StoreUnavailable
    if not found.get("exists") or not found.get("hanko_user_id"):
        return None
    return found["hanko_user_id"], found.get("name")
