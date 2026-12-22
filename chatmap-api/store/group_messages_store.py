"""
The chat groups a live map listens to and their messages. Only the groups
its owner enabled are kept, and their messages only for as many days as the
map says. The chat of a group and who sent a message are kept as
pseudonyms: they tell two groups or two people apart without saying which.
"""
import asyncio
import hashlib
import hmac
import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import case, delete, exists, func, or_, select, tuple_, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import (
    InterfaceError,
    MultipleResultsFound,
    OperationalError,
    SQLAlchemyError,
)
from sqlalchemy.orm import aliased

from data import decrypt_message
from db import (
    ChatGroup,
    ChatGroupPoint,
    GroupMessage,
    Map,
    MapKey,
    MessageSuggestion,
    Point,
    PointTag,
    PointTagChange,
    session_scope,
)
from results.error import (
    AlreadyLinked,
    ArchivedValue,
    InvalidTagValue,
    MapNotFound,
    MapNotLive,
    MessageDismissed,
    MessageLinked,
    StoreUnavailable,
    TooManyPlaces,
    UnknownGroup,
    UnknownKey,
    UnknownMessage,
    UnknownPoint,
    UnknownValue,
)
from settings import CHATMAP_ENC_KEY
from store.permissions import CONFIGURE, OWN, READ_MESSAGES, REVIEW, require
from store.point_tags_store import MESSAGE, RULE, SET, give_tag, lock_point
from store.suggestions import ACCEPTED, PENDING, ROW_DEFAULTS, answer_on_link, suggest
from store.received_messages_store import ReceivedMessage

logger = logging.getLogger(__name__)

# How many messages a read returns at most
PAGE_SIZE = 100
# What can be asked of the messages of a map, besides the ones not dismissed
NEW = "new"
LINKED = "linked"
DISMISSED = "dismissed"
SUGGESTED = "suggested"
# What is read in two stretches, by when each group was last reviewed (see _rank); the rest, newest first
BY_REVIEW = (None, NEW)
# How many days a map can keep the messages of its groups
MAX_KEPT_DAYS = 90
# How many places a group can be about
MAX_GROUP_PLACES = 2
# Longer texts are cut, so a message cannot fill the database
MAX_TEXT_LENGTH = 4000
# How many old messages a prune removes at a time, so it never holds the table long
PRUNE_CHUNK = 1000
# The database did not answer: worth trying again. Any other error is about the data
NOT_ANSWERING = (OperationalError, InterfaceError)


def pseudonym(map_id: str, value: str) -> str:
    # Keyed, so the pseudonym of a phone number cannot be found by trying them all
    digest = hmac.new(CHATMAP_ENC_KEY.encode(), f"{map_id}:{value}".encode(), hashlib.sha256)
    return digest.hexdigest()[:12]


def _sent_at(message: ReceivedMessage) -> datetime:
    sent_at = datetime.fromisoformat(message.date)
    return sent_at if sent_at.tzinfo else sent_at.replace(tzinfo=UTC)


def _live_map_of(db, user_id: str) -> str | None:
    return db.execute(select(Map.id).where(Map.owner_id == user_id, Map.is_live)).scalar_one_or_none()


def _live_map_for(db, map_id: str, user_id: str, action: str) -> Map:
    """The live map, when the user can do the action in it (see store.permissions)."""
    map_obj = require(db, map_id, user_id, action)
    if not map_obj.is_live:
        raise MapNotLive
    return map_obj


def _message_for(db, message_id: str, user_id: str, action: str) -> GroupMessage:
    """
    The message, locked until the transaction ends, when the user can do the
    action in its map and the map listens to its group. To anyone without a
    role in its map it does not exist; to a role that cannot, it is not authorized.
    """
    row = db.execute(
        select(GroupMessage, ChatGroup.enabled)
        .join(ChatGroup, ChatGroup.id == GroupMessage.group_id)
        .where(GroupMessage.id == message_id)
        .with_for_update(of=GroupMessage)
    ).one_or_none()
    if row is None or not row.enabled:
        raise UnknownMessage(message_id)
    try:
        require(db, row.GroupMessage.map_id, user_id, action)
    except MapNotFound:
        raise UnknownMessage(message_id)
    return row.GroupMessage


# The changes a message made, by a person or as a rule suggested, that are not undone, to points still in its map: what links it to them
def _live_links(message_id, map_id):
    return (
        (PointTagChange.message_id == message_id)
        & PointTagChange.source.in_((MESSAGE, RULE))
        & PointTagChange.undone_at.is_(None)
        & PointTagChange.point_id.in_(select(Point.id).where(Point.map_id == map_id))
    )


def _readable(message: ReceivedMessage) -> tuple[ReceivedMessage, str, str | None, datetime] | None:
    """
    A group message with its text, location and time, or None when it has
    neither text nor location, or cannot be read: one bad message is skipped
    without holding back the others.
    """
    try:
        # Postgres takes no NUL characters in a text
        text = (decrypt_message(message.text) or "").replace("\x00", "")[:MAX_TEXT_LENGTH]
        sent_at = _sent_at(message)
    except (ValueError, TypeError):
        logger.warning(f"Group message '{message.id}' skipped: it could not be read")
        return None
    location = (message.location or "").replace("\x00", "") or None
    return (message, text, location, sent_at) if text or location else None


def _insert(db, rows: list[dict], suggestions: dict[str, list[dict]]) -> int:
    """
    The messages of a batch, and what the words of the map suggest for each,
    in one go. A message the map already has is not kept again, nor are its
    suggestions.
    """
    kept = db.execute(
        insert(GroupMessage)
        .values(rows)
        .on_conflict_do_nothing(index_elements=["map_id", "stream_id"])
        .returning(GroupMessage.id)
    ).all()
    suggested = [suggestion for (message_id,) in kept for suggestion in suggestions.get(message_id, [])]
    if suggested:
        db.execute(insert(MessageSuggestion).values(suggested))
        _assign(db, {row["id"]: row for row in rows}, suggested)
    db.commit()
    return len(kept)


def _assign(db, rows: dict[str, dict], suggested: list[dict]) -> None:
    """
    Gives the places what the rules that assign by themselves say (the
    suggestions already accepted when they were made), as a link of the
    message at the time it was sent, by the rule and by nobody: it can be
    undone like any link. What cannot be given goes back to be suggested to a
    person: a value or a key archived in between, a place that has a newer
    report than the message, or a change the database did not take.
    """
    chosen = [item for item in suggested if item["state"] == ACCEPTED]
    if not chosen:
        return
    # The places locked in one go, in the order of their ids as any lock of many
    db.execute(
        select(Point.id).where(Point.id.in_({item["point_id"] for item in chosen})).order_by(Point.id).with_for_update()
    ).all()
    keys = {key.id: key for key in db.execute(select(MapKey).where(MapKey.id.in_({item["key_id"] for item in chosen}))).scalars()}
    for item in sorted(chosen, key=lambda item: rows[item["message_id"]]["sent_at"]):
        sent_at = rows[item["message_id"]]["sent_at"]
        try:
            with db.begin_nested():
                key = keys[item["key_id"]]
                if key.single and _changed_since(db, item["point_id"], key.id, sent_at):
                    _leave_to_a_person(db, item)
                    continue
                give_tag(
                    db, item["point_id"], key, SET, item["value_id"], None, sent_at, None,
                    source=RULE, message_id=item["message_id"],
                )
        except NOT_ANSWERING:
            raise
        except (KeyError, InvalidTagValue, UnknownValue, ArchivedValue, SQLAlchemyError) as error:
            logger.warning(f"A rule could not assign a status to a place: {type(error).__name__}")
            _leave_to_a_person(db, item)


def _changed_since(db, point_id: str, key_id: str, sent_at: datetime) -> bool:
    return db.execute(
        select(PointTagChange.id).where(
            PointTagChange.point_id == point_id, PointTagChange.key_id == key_id,
            PointTagChange.undone_at.is_(None), PointTagChange.happened_at > sent_at,
        ).limit(1)
    ).first() is not None


def _leave_to_a_person(db, item: dict) -> None:
    db.execute(update(MessageSuggestion).where(MessageSuggestion.id == item["id"]).values(state=PENDING, answered_at=None))


def _insert_one_by_one(db, rows: list[dict], suggestions: dict[str, list[dict]]) -> int:
    """After a batch the database did not take: each message on its own, skipping the ones it does not take."""
    kept = 0
    for row in rows:
        try:
            kept += _insert(db, [row], suggestions)
        except NOT_ANSWERING:
            raise
        except (SQLAlchemyError, ValueError) as error:
            db.rollback()
            logger.warning(f"Group message '{row['stream_id']}' skipped: the database did not take it ({type(error).__name__})")
    return kept


def _keep(device: str, messages: list[tuple[ReceivedMessage, str, str | None, datetime]]) -> int:
    with session_scope() as db:
        try:
            try:
                map_id = _live_map_of(db, device)
            except MultipleResultsFound:
                # Which map they belong to cannot be told, so they are kept in none
                logger.warning(f"Group messages of device '{device}' skipped: its owner has more than one live map")
                return 0
            if map_id is None:
                return 0
            chats = {message.chat: pseudonym(map_id, message.chat) for message, *_ in messages}
            groups = {
                group.chat: group
                for group in db.execute(
                    select(ChatGroup.chat, ChatGroup.id, ChatGroup.enabled_at).where(
                        ChatGroup.map_id == map_id, ChatGroup.enabled, ChatGroup.chat.in_(chats.values()),
                    )
                ).all()
            }
            rows = []
            # The pseudonym of the group of each message, by its id, for the rules
            chat_of = {}
            for message, text, location, sent_at in messages:
                group = groups.get(chats[message.chat])
                # Nothing said in a group before it was enabled is kept. Messages give
                # their time in whole seconds: one sent in the second it was enabled stays
                if group is None or sent_at < group.enabled_at.replace(microsecond=0):
                    continue
                rows.append({
                    # Given here, so what the words suggest can point to it
                    "id": str(uuid.uuid4()),
                    "map_id": map_id,
                    "group_id": group.id,
                    "stream_id": message.id,
                    "sender": pseudonym(map_id, message.sender),
                    "text": text,
                    "location": location,
                    "sent_at": sent_at,
                    **ROW_DEFAULTS,
                })
                chat_of[rows[-1]["id"]] = chats[message.chat]
            if not rows:
                return 0
            suggestions = _suggestions_or_none(db, map_id, rows, chat_of)
            try:
                return _insert(db, rows, suggestions)
            except NOT_ANSWERING:
                raise
            except (SQLAlchemyError, ValueError):
                # One message the database does not take must not hold back the others
                db.rollback()
                return _insert_one_by_one(db, rows, suggestions)
        except SQLAlchemyError as error:
            # The error says nothing more: its text would carry the messages
            db.rollback()
            logger.error(f"Save group messages of device '{device}' failed with: {type(error).__name__}")
            raise StoreUnavailable


def _suggestions_or_none(db, map_id: str, rows: list[dict], chat_of: dict[str, str]) -> dict[str, list[dict]]:
    """
    What the rules and words of the map make of new messages. They are a help
    to whoever reviews them: when they cannot be made, the messages are kept
    all the same, as if no rule read them (nothing highlighted nor hidden).
    """
    try:
        with db.begin_nested():
            return suggest(db, map_id, rows, chat_of, automatic=True)
    # Whatever fails in them, from the database or reading a text
    except Exception as error:  # noqa: BLE001
        logger.error(f"Suggest for group messages of map '{map_id}' failed with: {type(error).__name__}")
        for row in rows:
            row.update(ROW_DEFAULTS)
        return {}


# The ranks of a message in the order of review: sent after the last one reviewed in its group, and marked by a rule; after it; before it
MARKED = 2
AFTER_REVIEWED = 1
BEFORE_REVIEWED = 0


def _cutoffs(map_id: str, as_of: datetime):
    """
    When each group of a map was last reviewed, as it was at a time: the
    newest sent_at of its messages a person linked to a point (and did not
    undo) or dismissed by then. What a rule hid was not reviewed by anyone.
    A message brought back loses when it was dismissed: it stops counting.
    """
    reviewed = aliased(GroupMessage)
    linked_then = exists().where(
        PointTagChange.message_id == reviewed.id,
        PointTagChange.source.in_((MESSAGE, RULE)),
        # What a rule assigned by itself nobody reviewed
        PointTagChange.user_id.is_not(None),
        PointTagChange.recorded_at <= as_of,
        or_(PointTagChange.undone_at.is_(None), PointTagChange.undone_at > as_of),
    )
    dismissed_then = (reviewed.dismissed_at <= as_of) & reviewed.dismissed_by_rule.is_(False)
    return (
        select(reviewed.group_id, func.max(reviewed.sent_at).label("sent_at"))
        .where(reviewed.map_id == map_id, or_(linked_then, dismissed_then))
        .group_by(reviewed.group_id)
        .subquery("cutoffs")
    )


def _rank(map_id: str, as_of: datetime):
    """
    When each group was last reviewed (to join to its messages), and the
    rank of a message by it: MARKED, AFTER_REVIEWED or BEFORE_REVIEWED. A
    group nobody reviewed has all its messages after. Marked is what the rules
    or the words of the map left on it (what to highlight, or a place or value
    it suggests), which does not change when a person answers.
    """
    cutoffs = _cutoffs(map_id, as_of)
    marked = or_(
        # A message without highlights may keep them as a JSON null
        func.jsonb_typeof(GroupMessage.highlights) == "array",
        exists().where(MessageSuggestion.message_id == GroupMessage.id),
    )
    rank = case(
        (GroupMessage.sent_at <= cutoffs.c.sent_at, BEFORE_REVIEWED),
        (marked, MARKED),
        else_=AFTER_REVIEWED,
    ).label("rank")
    return cutoffs, rank


class GroupMessagesStore:

    @classmethod
    async def save(cls, device: str, messages: list[ReceivedMessage]) -> int:
        """
        Keeps a batch of group messages in the live map of the owner of the
        device that got them, the ones whose group is enabled there. Messages
        without text nor location are skipped; a message read twice is kept
        once. Answers how many were kept now. The database is used from a
        thread, so the API keeps answering meanwhile.
        """
        readable = [found for found in map(_readable, messages) if found]
        if not readable:
            return 0
        return await asyncio.to_thread(_keep, device, readable)

    @classmethod
    async def owns(cls, map_id: str, user_id: str) -> bool:
        """Whether the user owns the map: only the phone of the owner is asked for its groups."""
        with session_scope() as db:
            try:
                return db.execute(select(Map.owner_id).where(Map.id == map_id)).scalar_one_or_none() == user_id
            except SQLAlchemyError as error:
                logger.error(f"Fetch the owner of map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def groups(
            cls, map_id: str, user_id: str, phone_groups: list[dict],
    ) -> tuple[list[ChatGroup], dict[str, list[str]], int]:
        """
        The groups a live map keeps, with whether it listens to each one, to
        whoever reads its messages. To its owner, also the groups of their
        phone ([{chat, name}], as the connector lists them) the map does not
        keep yet. Also the places of the groups it keeps (the ids of their
        points, by group id) and how many days the map keeps their messages.
        """
        with session_scope() as db:
            try:
                map_obj = _live_map_for(db, map_id, user_id, READ_MESSAGES)
                # The phone is the WhatsApp of the owner: only they see the groups the map does not listen to
                if map_obj.owner_id != user_id:
                    phone_groups = []
                kept = {
                    group.chat: group
                    for group in db.execute(select(ChatGroup).where(ChatGroup.map_id == map_id)).scalars()
                }
                places = _places_of(db, map_id, [group.id for group in kept.values()])
                groups = []
                for phone_group in phone_groups:
                    chat = pseudonym(map_id, phone_group["chat"])
                    groups.append(kept.pop(chat, None) or ChatGroup(chat=chat, name=phone_group["name"], enabled=False))
                return groups + list(kept.values()), places, map_obj.messages_kept_days
            except SQLAlchemyError as error:
                logger.error(f"Fetch chat groups of map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def set_group(
            cls, map_id: str, user_id: str, chat: str, enabled: bool, delete_messages: bool,
            phone_groups: list[dict],
    ) -> tuple[ChatGroup, list[str]]:
        """
        Makes a live map listen to a group of the phone (by its pseudonym) or
        stop listening to it. A group stopped keeps its messages until they
        expire, unless delete_messages asks to remove them now. Returns it
        with its places, which stay either way.
        """
        with session_scope() as db:
            try:
                _live_map_for(db, map_id, user_id, OWN)
                group = db.execute(
                    select(ChatGroup).where(ChatGroup.map_id == map_id, ChatGroup.chat == chat)
                ).scalar_one_or_none()

                if enabled:
                    # Its name is taken from the phone when the map starts listening to it
                    name = next(
                        (phone_group["name"] for phone_group in phone_groups
                         if pseudonym(map_id, phone_group["chat"]) == chat),
                        None,
                    )
                    if group is None and name is None:
                        raise UnknownGroup(chat)
                    if group is None:
                        # Two enables at once make one group
                        db.execute(
                            insert(ChatGroup)
                            .values(map_id=map_id, chat=chat, name=name)
                            .on_conflict_do_nothing(index_elements=["map_id", "chat"])
                        )
                        group = db.execute(
                            select(ChatGroup).where(ChatGroup.map_id == map_id, ChatGroup.chat == chat)
                        ).scalar_one()
                    if name is not None:
                        group.name = name
                    if not group.enabled:
                        group.enabled = True
                        group.enabled_at = func.now()
                elif group is not None:
                    group.enabled = False
                    if delete_messages:
                        db.execute(delete(GroupMessage).where(GroupMessage.group_id == group.id))
                else:
                    raise UnknownGroup(chat)

                db.commit()
                db.refresh(group)
                return group, _places_of(db, map_id, [group.id]).get(group.id, [])
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Save chat group of map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def set_group_points(
            cls, map_id: str, user_id: str, chat: str, point_ids: list[str],
    ) -> tuple[ChatGroup, list[str]]:
        """
        The places a group a live map keeps (by its pseudonym) is about,
        instead of the ones it had: up to MAX_GROUP_PLACES points of the map,
        not removed. A point given twice counts once. Returns the group with
        its places.
        """
        with session_scope() as db:
            try:
                _live_map_for(db, map_id, user_id, CONFIGURE)
                # Locked, so two changes at once do not mix their places
                group = db.execute(
                    select(ChatGroup).where(ChatGroup.map_id == map_id, ChatGroup.chat == chat).with_for_update()
                ).scalar_one_or_none()
                if group is None:
                    raise UnknownGroup(chat)

                wanted = list(dict.fromkeys(point_ids))
                if len(wanted) > MAX_GROUP_PLACES:
                    raise TooManyPlaces(MAX_GROUP_PLACES)
                if wanted:
                    # Shared locks, so none of them goes before the group has it
                    found = set(db.execute(
                        select(Point.id)
                        .where(Point.id.in_(wanted), Point.map_id == map_id, Point.place, Point.removed.is_(False))
                        .with_for_update(read=True)
                    ).scalars())
                    missing = next((point_id for point_id in wanted if point_id not in found), None)
                    if missing is not None:
                        raise UnknownPoint(missing)

                db.execute(delete(ChatGroupPoint).where(ChatGroupPoint.group_id == group.id))
                if wanted:
                    db.execute(insert(ChatGroupPoint).values([
                        {"group_id": group.id, "point_id": point_id} for point_id in wanted
                    ]))
                db.commit()
                db.refresh(group)
                return group, _places_of(db, map_id, [group.id]).get(group.id, [])
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Save places of chat group of map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def set_kept_days(cls, map_id: str, user_id: str, days: int) -> int:
        """How many days a live map keeps the messages of its groups; older ones go on the next prune."""
        with session_scope() as db:
            try:
                map_obj = _live_map_for(db, map_id, user_id, CONFIGURE)
                map_obj.messages_kept_days = days
                db.commit()
                return days
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Save days messages are kept in map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def messages(
            cls, map_id: str, user_id: str, chat: str | None = None, before: tuple | None = None,
            state: str | None = None, as_of: datetime | None = None,
    ) -> tuple[list[tuple[GroupMessage, str, int | None]], dict[str, list[PointTagChange]], datetime]:
        """
        The messages of the groups a map listens to, each with the pseudonym
        of its group; one group with `chat`. A page holds up to PAGE_SIZE
        messages; `before` (where the last message of a page is in the order)
        asks for the next ones.

        By default the ones not dismissed; `state` asks for the NEW ones (not
        linked to any point nor dismissed), the LINKED, the DISMISSED, or the
        SUGGESTED (the rules or the words of the map suggest something a
        person has not answered yet). Also
        the changes each message of the page made to points (its links),
        undone ones too, newest first.

        All of them and the NEW ones go in two stretches, each with its rank
        (see _rank): first the ones sent after the last one a person reviewed
        in their group, the ones a rule marked on top; then the older ones.
        Within a rank, newest first. `before` is then (rank, sent_at, id);
        for the other states, which go newest first, (sent_at, id). Both
        times and ids go, since many messages can be sent in the same second.

        What was reviewed is taken as it was at `as_of`, so a review between
        two pages does not move messages from one stretch to the other: the
        first page gives the time (now, by the database), and the next ones
        ask with it. Returns the rows, their links and that time.
        """
        with session_scope() as db:
            try:
                require(db, map_id, user_id, READ_MESSAGES)
                if as_of is None:
                    as_of = db.execute(select(func.now())).scalar_one()
                linked = exists().where(_live_links(GroupMessage.id, GroupMessage.map_id))
                ranked = state in BY_REVIEW
                query = (
                    select(GroupMessage, ChatGroup.chat)
                    .join(ChatGroup, GroupMessage.group_id == ChatGroup.id)
                    .where(GroupMessage.map_id == map_id, ChatGroup.enabled)
                )
                if state == DISMISSED:
                    query = query.where(GroupMessage.dismissed_at.is_not(None))
                else:
                    query = query.where(GroupMessage.dismissed_at.is_(None))
                if state == NEW:
                    query = query.where(~linked)
                elif state == LINKED:
                    query = query.where(linked)
                elif state == SUGGESTED:
                    # A bulletin stays while something it suggests waits, even if other lines were linked
                    query = query.where(exists().where(
                        MessageSuggestion.message_id == GroupMessage.id, MessageSuggestion.state == PENDING,
                    ))
                if chat is not None:
                    query = query.where(ChatGroup.chat == chat)
                order = [GroupMessage.sent_at, GroupMessage.id]
                if ranked:
                    cutoffs, rank = _rank(map_id, as_of)
                    query = query.outerjoin(cutoffs, cutoffs.c.group_id == GroupMessage.group_id).add_columns(rank)
                    order = [rank, *order]
                if before is not None:
                    query = query.where(tuple_(*order) < tuple_(*before))
                query = query.order_by(*(column.desc() for column in order)).limit(PAGE_SIZE)
                rows = [(row.GroupMessage, row.chat, row.rank if ranked else None) for row in db.execute(query)]
                return rows, _links_of(db, map_id, [message.id for message, *_ in rows]), as_of
            except SQLAlchemyError as error:
                logger.error(f"Fetch group messages of map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def link(
            cls, message_id: str, user_id: str, point_id: str, key_id: str, *,
            value_id: str | None = None, value: str | None = None,
    ) -> tuple[PointTagChange, list[PointTag], bool]:
        """
        Gives a point of the map of a message the value of a key the message
        tells (Closed for Status): a change of its tag from the message, at
        the time it was sent. A message can tell about many points. Returns
        the change, what the point has for the key after it, and whether the
        point has it now: a message older than what the point has only goes
        to its history. Undoing the change (PointTagsStore.set_undone) undoes
        the link.
        """
        with session_scope() as db:
            try:
                message = _message_for(db, message_id, user_id, REVIEW)
                if message.dismissed_at is not None:
                    raise MessageDismissed(message_id)

                row = lock_point(db, point_id)
                # Messages tell about places, not about the reports of other messages
                if row is None or row.Point.map_id != message.map_id or row.Point.removed or not row.Point.place:
                    raise UnknownPoint(point_id)
                key = db.get(MapKey, key_id)
                if key is None or key.map_id != message.map_id:
                    raise UnknownKey(key_id)

                # The same message giving the same value to the same point again says nothing new
                same_value = PointTagChange.value_id == value_id if key.closed else PointTagChange.value == value
                twice = db.execute(
                    select(PointTagChange.id).where(
                        _live_links(message.id, message.map_id), PointTagChange.point_id == point_id,
                        PointTagChange.key_id == key_id, PointTagChange.action == SET, same_value,
                    )
                ).scalars().first()
                if twice is not None:
                    raise AlreadyLinked(twice)

                # What the message suggested for this place and key: confirmed when it is what the
                # link gives, wrong when not; about another place or key, still to be answered
                by_rule = answer_on_link(db, message.id, point_id, key_id, value_id)
                change, current = give_tag(
                    db, point_id, key, SET, value_id, value, message.sent_at, user_id,
                    source=RULE if by_rule else MESSAGE, message_id=message.id,
                )
                db.commit()
                db.refresh(change)
                for tag in current:
                    db.refresh(tag)
                applied = any(
                    tag.confirmed_at == change.happened_at and (tag.value_id, tag.value) == (change.value_id, value)
                    for tag in current
                )
                return change, current, applied
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Link group message '{message_id}' to point '{point_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def set_dismissed(
            cls, message_id: str, user_id: str, dismissed: bool,
    ) -> tuple[GroupMessage, str, list[PointTagChange]]:
        """
        Dismisses a message (it tells nothing about the points of the map) or
        brings it back. A message linked to a point is not dismissed: its
        links are undone first. Returns it with the pseudonym of its group and
        its links, as a read gives them.
        """
        with session_scope() as db:
            try:
                message = _message_for(db, message_id, user_id, REVIEW)
                if dismissed and message.dismissed_at is None:
                    if db.execute(select(exists().where(_live_links(message.id, message.map_id)))).scalar():
                        raise MessageLinked(message_id)
                    message.dismissed_at = func.now()
                elif not dismissed:
                    message.dismissed_at = None
                # From now on it is what a person did
                message.dismissed_by_rule = False
                db.commit()
                db.refresh(message)
                chat = db.get(ChatGroup, message.group_id).chat
                return message, chat, _links_of(db, message.map_id, [message.id]).get(message.id, [])
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Dismiss group message '{message_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def prune(cls) -> int:
        """Removes the messages each map keeps for longer than it says. Answers how many."""
        return await asyncio.to_thread(_prune)


def _places_of(db, map_id: str, group_ids: list[str]) -> dict[str, list[str]]:
    """
    The points these groups are about, by group. Points removed or moved to
    another map since are left out.
    """
    if not group_ids:
        return {}
    places = {}
    rows = db.execute(
        select(ChatGroupPoint.group_id, ChatGroupPoint.point_id)
        .join(Point, Point.id == ChatGroupPoint.point_id)
        .where(ChatGroupPoint.group_id.in_(group_ids), Point.map_id == map_id, Point.removed.is_(False))
        .order_by(ChatGroupPoint.group_id, ChatGroupPoint.point_id)
    ).all()
    for row in rows:
        places.setdefault(row.group_id, []).append(row.point_id)
    return places


def _links_of(db, map_id: str, message_ids: list[str]) -> dict[str, list[PointTagChange]]:
    """
    The changes these messages made to points of the map, by message, newest
    first. A point that moved to another map took its links with it.
    """
    if not message_ids:
        return {}
    links = {}
    changes = db.execute(
        select(PointTagChange)
        .join(MapKey, MapKey.id == PointTagChange.key_id)
        .join(Point, Point.id == PointTagChange.point_id)
        # Neither the changes of the keys of a map a point was in before, nor the ones of points that left this map
        .where(
            PointTagChange.message_id.in_(message_ids), PointTagChange.source.in_((MESSAGE, RULE)),
            MapKey.map_id == map_id, Point.map_id == map_id,
        )
        .order_by(PointTagChange.happened_at.desc(), PointTagChange.id.desc())
    ).scalars()
    for change in changes:
        links.setdefault(change.message_id, []).append(change)
    return links


def _prune() -> int:
    expired = (
        select(GroupMessage.id)
        .join(Map, GroupMessage.map_id == Map.id)
        .where(GroupMessage.sent_at < func.now() - func.make_interval(0, 0, 0, Map.messages_kept_days))
        .limit(PRUNE_CHUNK)
    )
    with session_scope() as db:
        try:
            removed = 0
            while True:
                chunk = db.execute(delete(GroupMessage).where(GroupMessage.id.in_(expired.scalar_subquery()))).rowcount
                db.commit()
                removed += chunk
                if chunk < PRUNE_CHUNK:
                    return removed
        except SQLAlchemyError as error:
            db.rollback()
            logger.error(f"Prune group messages failed with: {type(error).__name__}")
            raise StoreUnavailable
