# Guide — the WhatsApp bot against the shared scenarios

Not started. It begins once the branch `app-bot-3` is merged

## Purpose

The rules of the bot's conversation exist twice: in TypeScript in the app, which
has to answer without a connection, and in Python for WhatsApp. The folder
`conversation-scenarios/` holds the cases both sides must pass (see its
`README.md`). The app already runs them in its tests. The API does not, so
today nothing stops the two from drifting apart.

The goal is that `chatmap-api` runs the same files, and that the conversation of
the bot is decided by one function that needs no Redis and no database.

## Where it stands

- The app: `chatmap-app/src/conversation/` is a pure function,
  `step(conversation, input, bot) → StepResult`, and the result holds the new
  conversation, the messages and the orders.
  `chatmap-app/__tests__/conversation-scenarios.test.ts` runs every scenario of
  `scenarios/shared/` and `scenarios/app-only/` against it.
- The API: `chatmap-api/bot/flows/first_time_mapping/flow.py` (about 370 lines)
  is a state machine whose handlers mix the decision with its effects. Each one
  reads and writes Redis (`BotStateStore`: the state, the point id and the count
  of mistakes), sends messages (`MessageToSendStore`), marks messages as consumed
  (`BotConsumedMessagesStore`) and stores or deletes answers
  (`SurveyResponsesStore`). It cannot run a scenario without all of them.
- The current tests (`test/bot_tests/test_first_time_mapping_flow.py`) fake
  those stores one by one.

The scenarios were written from what the Python flow does, so a first run should
mostly pass. What fails is the list of differences to settle.

## The change

### A pure step

A new module next to the flow, for example
`chatmap-api/bot/flows/first_time_mapping/step.py`, with no imports of Redis,
SQLAlchemy or the stores.

- **State:** the step the conversation is at (`idle`, `waiting_location`,
  `waiting_media`, `waiting_answer`, `waiting_recovery`), the count of mistakes
  in a row, and the id of the point, if there is one. The questions already
  answered are an input, not part of the state: they come from
  `SurveyResponsesStore`.
- **Input:** a text, a location or a media (photo, video or audio).
- **Bot:** the configuration, with the shape of the `bot` that
  `GET /v2/maps` sends to the app (`conversation-scenarios/bots/*.json`).
- **Output:** the new state, the messages, and the orders. The messages are text,
  question and recovery, as in the scenarios; the orders are `record_answer` and
  `cancel_answers`.

What moves into it, from the handlers of `flow.py`:

- Counting mistakes, and offering cancel or restart when the count reaches the
  maximum.
- Choosing an option by its number, and what a wrong one does.
- Choosing the next question, and the end of the conversation.
- What cancelling and restarting do.
- What each step answers to a wrong input (the error message of the step, then
  its request again).

### The adapter

The handlers that remain are thin. Each one:

1. Loads the state from `BotStateStore` and the answers already given.
2. Turns the `ReceivedMessage` into an input.
3. Calls the step.
4. Sends the messages through `MessageToSendStore`. A question goes out as one
   numbered message (`BotConfiguredMessages.build_options_message`), and a
   recovery as `max_attempts_messages.full_message()`.
5. Carries out the orders: `record_answer` and `cancel_answers` go to
   `SurveyResponsesStore`.
6. Saves or deletes the state, and marks the message as consumed.

What stays outside the step, in the adapter: marking messages as consumed so a
message is not handled twice, creating the point (the live pipeline does it, and
the flow only receives its id), and the format of WhatsApp.

### The test

A pytest file, for example `test/bot_tests/test_shared_scenarios.py`, that
reads `conversation-scenarios/scenarios/shared/*.json` and the bot each one
names, runs the steps and compares `bot_says`, `orders` and `then`. The names of
the steps map to the states of `FirstTimeMappingState`: `idle` to `IDLE`,
`waiting_location` to `WAITING_COORDINATES`, `waiting_media` to
`WAITING_FOR_DATA_MAPPING`, `waiting_answer` to `WAITING_SURVEY_ANSWER` and
`waiting_recovery` to `WAITING_RECOVERY_CHOICE`.

The runner must reject a scenario in `shared/` that uses anything of
`app-only/`, as the README says.

## Things to settle

- **How the tests reach the scenarios.** `compose.dev.yml` mounts only
  `./chatmap-api` in the API container, so `conversation-scenarios/` is not
  there. Mount it (read only), or run the tests where the whole repository is
  visible. Decide how before writing the runner.
- **Digits.** Python accepts any Unicode digit as an option number (`٣`,
  `０２`) and fails with `²`, because `str.isdigit()` is true for it and `int()`
  rejects it. The app accepts only `0-9`. It was left out on purpose: the
  scenarios use only ASCII digits, and each side keeps its own rule until
  someone decides.
- **Mistake that arrives in the first state.** Python treats a location before
  the greeting as a mistake that counts: it greets, asks for the location and
  records one mistake. The scenario `location-before-the-greeting.json` already
  says so; check that the step does the same.
- **Where the limit of mistakes bites.** The offer to cancel or restart comes at
  the first wrong input after the maximum has been reached, and the count stays
  at the maximum (`too-many-mistakes-then-cancel.json`). Keep that, not an off
  by one.
- **Free text.** A free text question takes any text as typed, spaces included.
  The app ignores a text of only spaces; WhatsApp does not need to.

## Order of work

1. Write the test with the runner and make it fail against a step that does
   nothing (the red step), with the scenarios reachable.
2. Write the step until every shared scenario passes, with `flow.py` untouched.
3. Rewrite the handlers of `flow.py` as the adapter, one by one, running the
   current tests of the flow after each.
4. Reduce `test_first_time_mapping_flow.py` to what the adapter adds: the stores
   and the consumed messages. What the scenarios cover is no longer tested twice.
5. Check by hand the paths WhatsApp has and the scenarios do not: a message
   already consumed, a media with no point id, and a fallback while a question is
   waiting.

## Risks

- It is production code that answers people today. The adapter must keep what
  the flow does with Redis exactly: the order of saving the state, the count of
  mistakes, and the consumed messages.
- A message that is delivered twice must still be handled once. That belongs to
  the adapter, so no scenario shows it: it needs its own tests.
- A conversation in progress when the change is deployed keeps its state in
  Redis. The names of the states and the keys must not change.

## Out of scope

- Any change to what the bot says or asks.
- The app's own inputs: tapping an option, "Continue without media" and the rest
  of `scenarios/app-only/`.
- Sharing the step between the two sides as code. They are two implementations
  held together by the same cases.

## Done when

- Every file of `scenarios/shared/` passes in the app and in the API.
- A new scenario added to the folder runs on both sides without touching either
  runner.
- `flow.py` has no decision left that the step makes.
