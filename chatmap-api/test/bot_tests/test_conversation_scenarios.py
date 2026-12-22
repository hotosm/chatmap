import json
from datetime import datetime, timezone
from pathlib import Path

import pytest
from sqlalchemy import select

from bot.configured_messages import BotConfiguredMessages, BotMaxAttemptsMessages, BotMessage, BotStep
from bot.flows.first_time_mapping.flow import FirstTimeMappingFlow, FirstTimeMappingState
from bot.flows.flow import BotFlowContext
from conversation_engine.event import EventName
from db import Map
from store.bot_state_store import BotStateStore
from store.survey_responses_store import SurveyResponse, SurveyResponsesStore

SCENARIOS_ROOT = Path(__file__).resolve().parents[3] / "conversation-scenarios"
OCCURRED_AT = datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc)
SENDER = "device-1"
RECIPIENT = "user-enc-1"
STATE_KEY = f"bot_state:{FirstTimeMappingFlow.name}:scenario"

MEDIA_EVENTS = {
    "photo": EventName.USER_UPLOAD_PHOTO,
    "video": EventName.USER_UPLOAD_VIDEO,
    "audio": EventName.USER_UPLOAD_AUDIO,
}

STEP_OF_STATE = {
    FirstTimeMappingState.IDLE.name: "idle",
    FirstTimeMappingState.WAITING_COORDINATES.name: "waiting_location",
    FirstTimeMappingState.WAITING_FOR_DATA_MAPPING.name: "waiting_media",
    FirstTimeMappingState.WAITING_SURVEY_ANSWER.name: "waiting_answer",
    FirstTimeMappingState.WAITING_RECOVERY_CHOICE.name: "waiting_recovery",
    FirstTimeMappingState.MAPPING_COMPLETED.name: "idle",
}

ORDERS_WHATSAPP_HAS = {"record_answer", "cancel_answers"}
APP_ONLY_INPUTS = {"choose_option", "choose_recovery_option", "skip_media", "survey_closed", "point_rejected"}
APP_ONLY_ORDERS = {"create_point", "attach_media", "finish_point"}
WHATSAPP_ONLY_ORDERS = {"cancel_answers"}


class InMemoryRedisHashes:
    def __init__(self):
        self.hashes: dict[str, dict[str, str]] = {}

    async def hgetall(self, key: str) -> dict[str, str]:
        return dict(self.hashes.get(key, {}))

    async def hget(self, key: str, field: str) -> str | None:
        return self.hashes.get(key, {}).get(field)

    async def hset(self, key: str, mapping: dict) -> None:
        self.hashes.setdefault(key, {}).update({name: str(value) for name, value in mapping.items()})

    async def hincrby(self, key: str, field: str, amount: int) -> int:
        fields = self.hashes.setdefault(key, {})
        fields[field] = str(int(fields.get(field, "0")) + amount)
        return int(fields[field])

    async def delete(self, key: str) -> None:
        self.hashes.pop(key, None)


class RecordedMessagesToSend:
    def __init__(self):
        self.parts: list[str] = []

    async def send_message(self, sender: str, to: str, messages: str | list[str]) -> None:
        self.parts.extend([messages] if isinstance(messages, str) else list(messages))


class SurveyResponsesStoreRecordingDeletions(SurveyResponsesStore):
    def __init__(self):
        self.deletions = 0

    async def delete_responses(self, map_id: str, point_id: str) -> None:
        self.deletions += 1
        await super().delete_responses(map_id=map_id, point_id=point_id)


class InMemoryConsumedMessages:
    def __init__(self):
        self.consumed: set[tuple[str, str]] = set()

    async def mark_consumed(self, device: str, message_id: str, occurred_at: datetime) -> None:
        self.consumed.add((device, message_id))

    async def is_consumed(self, device: str, message_id: str) -> bool:
        return (device, message_id) in self.consumed


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _scenarios_in(folder: str) -> list[tuple[str, dict]]:
    directory = SCENARIOS_ROOT / "scenarios" / folder

    if not directory.is_dir():
        raise FileNotFoundError(f"The conversation scenarios are not at {directory}")

    return [(path.name, _read_json(path)) for path in sorted(directory.glob("*.json"))]


def _configured_messages_of(bot_name: str) -> BotConfiguredMessages:
    bot = _read_json(SCENARIOS_ROOT / "bots" / f"{bot_name}.json")
    steps = [
        BotMessage(id="start", bot_step=BotStep.START, prompt=bot["start"], error_message=""),
        BotMessage(id="location", bot_step=BotStep.LOCATION, prompt=bot["location"]["prompt"],
                   error_message=bot["location"]["error_message"]),
        BotMessage(id="media", bot_step=BotStep.MEDIA, prompt=bot["media"]["prompt"],
                   error_message=bot["media"]["error_message"]),
        BotMessage(id="end", bot_step=BotStep.END, prompt=bot["end"], error_message=""),
    ]
    questions = [
        BotMessage(id=question["id"], bot_step=BotStep(question["kind"]), prompt=question["prompt"],
                   error_message=question["error_message"], options=list(question["options"]))
        for question in bot["survey_questions"]
    ]
    max_attempts = bot["max_attempts"]

    return BotConfiguredMessages(
        max_attempts_messages=BotMaxAttemptsMessages(
            max_attempts_quantity=max_attempts["max_attempts_quantity"],
            notify_message=max_attempts["notify_message"],
            to_restart=max_attempts["to_restart"],
            to_cancel=max_attempts["to_cancel"],
        ),
        messages=steps + questions,
    )


def _features_whatsapp_does_not_have(scenario: dict) -> list[str]:
    found = []

    if scenario["bot"] is None:
        found.append("a map without a bot")

    for step in scenario["steps"]:
        if "before" in step:
            found.append("before")
        if "bubble" in step:
            found.append("bubble")
        if "allows" in step["then"]:
            found.append("then.allows")
        if step["input"]["type"] in APP_ONLY_INPUTS:
            found.append(f"input {step['input']['type']}")
        found.extend(f"order {order['type']}" for order in step["orders"] if order["type"] in APP_ONLY_ORDERS)

    return found


def _whatsapp_only_orders_in(scenario: dict) -> list[str]:
    return [
        order["type"]
        for step in scenario["steps"]
        for order in step["orders"]
        if order["type"] in WHATSAPP_ONLY_ORDERS
    ]


def _as_whatsapp_text(message: dict) -> str:
    if message["kind"] == "text":
        return message["text"]
    if message["kind"] == "question":
        return BotConfiguredMessages.build_options_message(message["prompt"], message["options"])
    if message["kind"] == "recovery":
        return BotConfiguredMessages.build_options_message(message["text"], message["options"])
    raise ValueError(f"Unknown bot message kind: {message['kind']}")


def _expected_orders(step: dict) -> list[dict]:
    orders = []
    for order in step["orders"]:
        if order["type"] == "record_answer":
            orders.append({"type": "record_answer", "question_id": order["question_id"], "answer": order["answer"]})
        elif order["type"] in ORDERS_WHATSAPP_HAS:
            orders.append({"type": order["type"]})
    return orders


def _answers_by_point(database_session, map_id: str) -> dict[str, dict[str, dict]]:
    rows = database_session.execute(
        select(SurveyResponse.point_id, SurveyResponse.answers).where(SurveyResponse.map_id == map_id)
    ).all()
    return {point_id: dict(answers or {}) for point_id, answers in rows}


def _orders_given(before: dict[str, dict[str, dict]], after: dict[str, dict[str, dict]], deletions: int) -> list[dict]:
    orders = []

    for point_id, answers in after.items():
        for question_id, entry in answers.items():
            if question_id not in before.get(point_id, {}):
                orders.append({"type": "record_answer", "question_id": question_id, "answer": entry["answer"]})

    orders.extend({"type": "cancel_answers"} for _ in range(deletions))
    return orders


async def _run_scenario(scenario: dict, map_id: str, database_session) -> None:
    database_session.add(Map(id=map_id, name=scenario["name"], owner_id="scenario-owner"))
    database_session.flush()

    configured_messages = _configured_messages_of(scenario["bot"])
    redis_hashes = InMemoryRedisHashes()
    bot_state_store = BotStateStore(redis_hashes)
    consumed_messages = InMemoryConsumedMessages()
    survey_responses_store = SurveyResponsesStoreRecordingDeletions()

    for index, step in enumerate(scenario["steps"], start=1):
        where = f"step {index} ({json.dumps(step['input'])})"
        message_id = f"{map_id}-message-{index}"
        messages_to_send = RecordedMessagesToSend()
        input_type = step["input"]["type"]

        if input_type == "text":
            event, answer = EventName.USER_SEND_TEXT, step["input"]["text"]
        elif input_type == "location":
            event, answer = EventName.USER_SEND_COORDINATES, ""
        elif input_type == "media":
            event, answer = MEDIA_EVENTS[step["input"]["media"]], ""
        else:
            raise ValueError(f"{where}: WhatsApp has no input {input_type}")

        point_id = await bot_state_store.fetch_field(bot_state_key=STATE_KEY, field="point_id")

        flow = await FirstTimeMappingFlow.create(
            bot_state_key=STATE_KEY,
            bot_state_store=bot_state_store,
            message_to_send_store=messages_to_send,
            bot_consumed_messages_store=consumed_messages,
            survey_responses_store=survey_responses_store,
        )
        context = BotFlowContext(
            state_key=STATE_KEY,
            recipient=RECIPIENT,
            sender=SENDER,
            answer=answer,
            message_id=message_id,
            occurred_at=OCCURRED_AT,
            point_id=point_id,
            map_id=map_id,
            configured_messages=configured_messages,
        )

        answers_before = _answers_by_point(database_session, map_id)
        deletions_before = survey_responses_store.deletions
        await flow.call(current_event=event, context=context)
        answers_after = _answers_by_point(database_session, map_id)
        deletions = survey_responses_store.deletions - deletions_before

        state = await bot_state_store.fetch_state(bot_state_key=STATE_KEY)
        step_now = STEP_OF_STATE[state.get("state", FirstTimeMappingState.IDLE.name)]
        mistakes_now = int(state.get("fallback_count") or 0)

        assert (where, messages_to_send.parts) == (where, [_as_whatsapp_text(m) for m in step["bot_says"]])
        assert (where, _orders_given(answers_before, answers_after, deletions)) == (where, _expected_orders(step))
        assert (where, step_now, mistakes_now) == (where, step["then"]["step"], step["then"]["mistakes"])


@pytest.mark.parametrize("file_name, scenario", _scenarios_in("shared"), ids=lambda value: value
                         if isinstance(value, str) else "")
async def test_shared_scenario(file_name, scenario, database_session):
    assert _features_whatsapp_does_not_have(scenario) == []
    assert _whatsapp_only_orders_in(scenario) == []
    await _run_scenario(scenario, map_id=f"scenario-{file_name}", database_session=database_session)


@pytest.mark.parametrize("file_name, scenario", _scenarios_in("whatsapp-only"), ids=lambda value: value
                         if isinstance(value, str) else "")
async def test_whatsapp_only_scenario(file_name, scenario, database_session):
    assert _features_whatsapp_does_not_have(scenario) == []
    await _run_scenario(scenario, map_id=f"scenario-{file_name}", database_session=database_session)
