from bot.configured_messages import SURVEY_STEPS, BotStep
from store.bot_setup.model import Channel, Setup

# Options are numbered with keycap emoji on WhatsApp, which run out at the tenth
MIN_OPTIONS = 2
MAX_OPTIONS = 10

# Steps the bot sends on WhatsApp without expecting an answer, and the ones it asks something with
TEXT_STEPS = (BotStep.START, BotStep.END)
ANSWERING_STEPS = (BotStep.MEDIA, BotStep.LOCATION)


def _filled(text: str | None) -> bool:
    return bool((text or "").strip())


def effective_channels(stored: set[Channel], is_live: bool) -> set[Channel]:
    channels = set(stored) or {Channel.WHATSAPP}

    # An unlinked map is never linked again, so WhatsApp is gone for good
    return channels if is_live else channels - {Channel.WHATSAPP}


def setup_problem(setup: Setup) -> str | None:
    """
    What keeps a configuration from being saved, or None. A half-written
    question is rejected with the bot on or off; the rest only matters to
    turn it on.
    """
    if not setup.channels:
        return "the bot needs at least one channel"

    on_whatsapp = Channel.WHATSAPP in setup.channels
    questions = [message for message in setup.messages if message.bot_step in SURVEY_STEPS]
    fixed = {}

    for message in setup.messages:
        if message.bot_step in SURVEY_STEPS:
            continue
        if message.bot_step == BotStep.MAX_ATTEMPTS:
            return "the max attempts message is configured through 'max_attempts_messages', not 'messages'"
        if message.bot_step in fixed:
            return f"'{message.bot_step.value}' can only be configured once"
        fixed[message.bot_step] = message

    for question in questions:
        if not _filled(question.prompt):
            return "every survey question needs its question text"
        # Only WhatsApp can get a wrong answer; the app offers nothing else to pick
        if on_whatsapp and not _filled(question.error_message):
            return "every survey question needs an incorrect answer message"
        if question.bot_step == BotStep.SINGLE_CHOICE:
            if not MIN_OPTIONS <= len([option for option in question.options if _filled(option)]) <= MAX_OPTIONS:
                return f"a single choice question needs between {MIN_OPTIONS} and {MAX_OPTIONS} options"
        elif any(_filled(option) for option in question.options):
            return "a free text question takes no options"

    if not setup.bot_active:
        return None

    if not on_whatsapp:
        return None if questions else "the bot cannot be enabled on the app without survey questions"

    if not _filled(setup.keyword):
        return "the bot cannot be enabled without a keyword"

    for step in TEXT_STEPS + ANSWERING_STEPS:
        message = fixed.get(step)
        if message is None or not _filled(message.prompt):
            return f"the bot cannot be enabled without a '{step.value}' message"

    for step in ANSWERING_STEPS:
        if not _filled(fixed[step].error_message):
            return f"the bot cannot be enabled without an incorrect answer for '{step.value}'"

    attempts = setup.max_attempts_messages
    if not (_filled(attempts.notify_message) and _filled(attempts.to_restart) and _filled(attempts.to_cancel)):
        return "the bot cannot be enabled without the max attempts message and its two options"
    if attempts.max_attempts_quantity < 1:
        return "the max attempts quantity must be at least 1"

    return None


def stays_on_after_unlinking(stored: set[Channel], question_count: int) -> bool:
    # Unlinked, the app is the only channel left: the bot stays on if the owner had it and it has something to ask
    return Channel.APP in stored and question_count > 0
