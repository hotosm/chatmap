import pytest

from bot.configured_messages import BotStep
from store.bot_setup.model import Channel, MaxAttempts, Setup, SetupMessage
from store.bot_setup.rules import effective_channels, setup_problem, stays_on_after_unlinking

_WHATSAPP = frozenset({Channel.WHATSAPP})
_APP = frozenset({Channel.APP})
_BOTH = frozenset({Channel.WHATSAPP, Channel.APP})


def _message(bot_step, prompt="a message", error_message=None, options=()):
    return SetupMessage(id=None, bot_step=bot_step, position=None, prompt=prompt, error_message=error_message,
                        options=list(options))


def _steps():
    """The WhatsApp steps the bot needs to be turned on."""
    return [
        _message(BotStep.START, "Hi, I'm the ChatMap bot"),
        _message(BotStep.LOCATION, "Share the location", "That is not a location"),
        _message(BotStep.MEDIA, "Send the content", "That is not a photo"),
        _message(BotStep.END, "Done, it is on the map"),
    ]


def _single_choice(prompt="Condition of the place?", error_message: str | None = "Pick a number",
                   options=("Good", "Bad")):
    return _message(BotStep.SINGLE_CHOICE, prompt, error_message, options)


def _free_text(prompt="Any comment?", error_message: str | None = "Send a text", options=()):
    return _message(BotStep.FREE_TEXT, prompt, error_message, options)


def _attempts(**overrides):
    return MaxAttempts(**{"max_attempts_quantity": 3, "notify_message": "Too many tries", "to_restart": "Restart",
                          "to_cancel": "Cancel", **overrides})


def _setup(bot_active=True, channels=_BOTH, messages=None, max_attempts_messages=None, keyword="echo"):
    return Setup(
        bot_active=bot_active,
        channels=channels,
        keyword=keyword,
        messages=_steps() + [_single_choice()] if messages is None else messages,
        max_attempts_messages=_attempts() if max_attempts_messages is None else max_attempts_messages,
    )


# ---- effective channels ----

@pytest.mark.parametrize("stored, is_live, expected", [
    (set(), True, {Channel.WHATSAPP}),
    (set(), False, set()),
    ({Channel.APP}, True, {Channel.APP}),
    ({Channel.APP}, False, {Channel.APP}),
    ({Channel.WHATSAPP, Channel.APP}, True, {Channel.WHATSAPP, Channel.APP}),
    ({Channel.WHATSAPP, Channel.APP}, False, {Channel.APP}),
    ({Channel.WHATSAPP}, False, set()),
])
def test_effective_channels_default_to_whatsapp_and_drop_it_on_an_unlinked_map(stored, is_live, expected):
    assert effective_channels(stored, is_live) == expected


# ---- rules that hold with the bot on or off ----

@pytest.mark.parametrize("bot_active", [True, False])
def test_a_setup_needs_at_least_one_channel(bot_active):
    assert setup_problem(_setup(bot_active=bot_active, channels=frozenset())) == "the bot needs at least one channel"


@pytest.mark.parametrize("channels", [_WHATSAPP, _APP, _BOTH])
def test_a_complete_setup_on_any_channel_has_no_problem(channels):
    assert setup_problem(_setup(channels=channels)) is None


@pytest.mark.parametrize("bot_active", [True, False])
def test_a_fixed_step_can_only_be_configured_once(bot_active):
    setup = _setup(bot_active=bot_active, messages=_steps() + [_message(BotStep.START, "Hello again")])

    assert setup_problem(setup) == "'start' can only be configured once"


def test_the_max_attempts_message_does_not_go_among_the_messages():
    setup = _setup(messages=_steps() + [_message(BotStep.MAX_ATTEMPTS, "Too many tries")])

    assert setup_problem(setup) == (
        "the max attempts message is configured through 'max_attempts_messages', not 'messages'"
    )


@pytest.mark.parametrize("bot_active", [True, False])
@pytest.mark.parametrize("question", [_single_choice(prompt=" "), _free_text(prompt="")])
def test_a_survey_question_needs_its_text(bot_active, question):
    setup = _setup(bot_active=bot_active, channels=_APP, messages=[question])

    assert setup_problem(setup) == "every survey question needs its question text"


@pytest.mark.parametrize("channels", [_WHATSAPP, _BOTH])
@pytest.mark.parametrize("question", [_single_choice(error_message=None), _free_text(error_message=" ")])
def test_with_whatsapp_a_survey_question_needs_its_incorrect_answer_message(channels, question):
    setup = _setup(channels=channels, messages=_steps() + [question])

    assert setup_problem(setup) == "every survey question needs an incorrect answer message"


@pytest.mark.parametrize("question", [_single_choice(error_message=None), _free_text(error_message="")])
def test_without_whatsapp_a_survey_question_needs_no_incorrect_answer_message(question):
    assert setup_problem(_setup(channels=_APP, messages=[question])) is None


@pytest.mark.parametrize("options", [("Good",), ("Good", " "), tuple(str(n) for n in range(11))])
def test_a_single_choice_question_needs_between_two_and_ten_options(options):
    setup = _setup(channels=_APP, messages=[_single_choice(options=options)])

    assert setup_problem(setup) == "a single choice question needs between 2 and 10 options"


def test_a_free_text_question_takes_no_options():
    setup = _setup(channels=_APP, messages=[_free_text(options=("Good",))])

    assert setup_problem(setup) == "a free text question takes no options"


# ---- rules to turn the bot on ----

@pytest.mark.parametrize("channels", [_WHATSAPP, _BOTH])
def test_with_whatsapp_the_bot_cannot_be_turned_on_without_a_keyword(channels):
    setup = _setup(channels=channels, keyword="  ")

    assert setup_problem(setup) == "the bot cannot be enabled without a keyword"


@pytest.mark.parametrize("keyword", [None, "  "])
def test_without_whatsapp_the_keyword_is_not_needed(keyword):
    setup = _setup(channels=_APP, keyword=keyword)

    assert setup_problem(setup) is None


def test_with_the_bot_off_the_keyword_is_not_needed():
    assert setup_problem(_setup(bot_active=False, channels=_WHATSAPP, keyword=None)) is None


@pytest.mark.parametrize("channels", [_WHATSAPP, _BOTH])
@pytest.mark.parametrize("missing", [BotStep.START, BotStep.LOCATION, BotStep.MEDIA, BotStep.END])
def test_with_whatsapp_the_bot_cannot_be_turned_on_without_a_step(channels, missing):
    steps = [step for step in _steps() if step.bot_step != missing]

    assert setup_problem(_setup(channels=channels, messages=steps)) == (
        f"the bot cannot be enabled without a '{missing.value}' message"
    )


@pytest.mark.parametrize("step", [BotStep.LOCATION, BotStep.MEDIA])
def test_with_whatsapp_the_bot_cannot_be_turned_on_without_the_incorrect_answer_of_a_step(step):
    steps = [_message(s.bot_step, s.prompt) if s.bot_step == step else s for s in _steps()]

    assert setup_problem(_setup(channels=_WHATSAPP, messages=steps)) == (
        f"the bot cannot be enabled without an incorrect answer for '{step.value}'"
    )


@pytest.mark.parametrize("field", ["notify_message", "to_restart", "to_cancel"])
def test_with_whatsapp_the_bot_cannot_be_turned_on_without_the_max_attempts_message(field):
    setup = _setup(channels=_WHATSAPP, max_attempts_messages=_attempts(**{field: ""}))

    assert setup_problem(setup) == (
        "the bot cannot be enabled without the max attempts message and its two options"
    )


def test_with_whatsapp_the_max_attempts_quantity_must_be_at_least_one():
    setup = _setup(channels=_WHATSAPP, max_attempts_messages=_attempts(max_attempts_quantity=0))

    assert setup_problem(setup) == "the max attempts quantity must be at least 1"


def test_with_whatsapp_the_bot_can_be_turned_on_without_survey_questions():
    assert setup_problem(_setup(channels=_WHATSAPP, messages=_steps())) is None


def test_only_on_the_app_the_bot_cannot_be_turned_on_without_survey_questions():
    setup = _setup(channels=_APP, messages=_steps(), max_attempts_messages=MaxAttempts())

    assert setup_problem(setup) == "the bot cannot be enabled on the app without survey questions"


def test_only_on_the_app_the_bot_can_be_turned_on_without_the_steps_nor_the_max_attempts_message():
    setup = _setup(channels=_APP, messages=[_free_text(error_message=None)], max_attempts_messages=MaxAttempts())

    assert setup_problem(setup) is None


@pytest.mark.parametrize("channels", [_WHATSAPP, _APP])
def test_with_the_bot_off_a_setup_without_steps_nor_questions_has_no_problem(channels):
    setup = _setup(bot_active=False, channels=channels, messages=[], max_attempts_messages=MaxAttempts())

    assert setup_problem(setup) is None


# ---- unlinking ----

@pytest.mark.parametrize("stored, question_count, expected", [
    ({Channel.APP}, 1, True),
    ({Channel.WHATSAPP, Channel.APP}, 2, True),
    ({Channel.APP}, 0, False),
    ({Channel.WHATSAPP}, 3, False),
    (set(), 3, False),
])
def test_once_unlinked_the_bot_stays_on_only_if_the_app_has_something_to_ask(stored, question_count, expected):
    assert stays_on_after_unlinking(stored, question_count) is expected
