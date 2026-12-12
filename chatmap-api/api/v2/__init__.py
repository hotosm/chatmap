from fastapi import APIRouter

from api.v2.routes import (
    bot, contributors, health, invitations, keys, maps, media, members, messages, places, points, rules, survey, tags,
)
from settings import ENABLE_GROUP_MESSAGES

router = APIRouter(prefix="/v2")
router.include_router(bot.router)
router.include_router(contributors.router)
router.include_router(health.router)
router.include_router(invitations.router)
router.include_router(maps.router)
router.include_router(media.router)
router.include_router(points.router)
router.include_router(survey.router)
router.include_router(tags.router)
router.include_router(keys.router)
router.include_router(members.router)
# Without the switch nothing of the chat groups is kept, not even their names
if ENABLE_GROUP_MESSAGES:
    router.include_router(messages.router)
    router.include_router(rules.router)
    # The other names of places are for reading the messages of the groups
    router.include_router(places.router)
