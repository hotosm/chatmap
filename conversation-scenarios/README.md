# Conversation scenarios

Cases of the conversation of the bot, shared by `chatmap-app` and `chatmap-api`.
The rules of the bot exist twice: in TypeScript in the app, which has to answer
without a connection, and in Python for WhatsApp. Both test suites read these
files and run them against their own code, so one side cannot change alone.

## Folders

- `bots/`: bot configurations, with the shape of the `bot` that `GET /v2/maps`
  sends to the app. A scenario names one by its file name.
- `scenarios/shared/`: the cases both sides run.
- `scenarios/app-only/`: the cases only the app runs, for what WhatsApp does
  not have, such as tapping an option or "Continue without media".
- `scenarios/whatsapp-only/`: the cases only WhatsApp runs, where the two sides
  differ on purpose. Cancelling deletes the answers on WhatsApp, and keeps them
  in the app.

## A scenario

```json
{
  "name": "what the case shows",
  "bot": "with-survey",
  "steps": [
    {
      "input": {"type": "text", "text": "hello"},
      "bot_says": [{"kind": "text", "text": "Welcome"}],
      "orders": [],
      "then": {"step": "waiting_location", "mistakes": 0}
    }
  ]
}
```

A scenario always starts from a conversation that has not begun. Each step is
one thing the user sends, and what must happen then.

- **`input`**: `{"type": "text", "text": ...}`, `{"type": "location"}` or
  `{"type": "media", "media": "photo" | "video" | "audio"}`.
- **`bot_says`**: the messages the bot sends, in order.
  - `{"kind": "text", "text": ...}`
  - `{"kind": "question", "question_id", "prompt", "options"}`: WhatsApp writes
    it as one numbered message; the app draws it as a question.
  - `{"kind": "recovery", "text", "options"}`: the message offered after too
    many mistakes, with cancel first and restart second.
- **`orders`**: only the orders both sides have.
  - `{"type": "record_answer", "question_id", "answer", "option_number"}`, with
    `option_number` null for free text.

  Creating the point or attaching its media is done by each side in its own
  way, so no scenario lists those orders.
- **`then`**: the step the conversation is at and how many mistakes in a row it
  counts. The steps are `idle`, `waiting_location`, `waiting_media`,
  `waiting_answer` and `waiting_recovery`.

## What only the app-only scenarios add

A shared scenario is rejected if it uses any of this.

- **`"bot": null`**: a map without a bot, which only takes a location and then
  media or none, and says nothing.
- **More inputs**:
  - `{"type": "choose_option", "question_id", "option_number"}`: tapping an
    option of a question. A tap on a question that is not the one waiting is
    ignored.
  - `{"type": "choose_recovery_option", "option_number"}`: tapping cancel (1)
    or restart (2).
  - `{"type": "skip_media"}`: "Continue without media".
  - `{"type": "survey_closed"}`: the server rejected an answer of the point of
    this conversation because the bot was turned off. With a point, the survey
    ends; without one, nothing changes.
  - `{"type": "point_rejected"}`: the server rejected the point of this
    conversation. With a point, the conversation ends, with or without a bot;
    without one, nothing changes.
- **More orders**, which each side does its own way, so only the app lists them:
  - `{"type": "create_point"}`: the location starts the point.
  - `{"type": "attach_media"}`: the media goes to the point.
  - `{"type": "finish_point"}`: no more parts will come for the point. It comes
    after the last answer, after the media of a bot without a survey, after
    cancelling, and on restart when the point exists.
- **`bubble`**, on a step: what the chat shows for what the user sent.
  - `plain`: the message, without a mark.
  - `not_saved`: the message with the "not saved" mark, for a location or media
    the bot did not use.
  - `none`: no message at all, for what is ignored.
- **`then.allows`**: what the screen may offer now, from `text`, `location`,
  `media`, `skip_media` and `options` (tappable options).
- **`before`**, on a step: `{"bot_changes_to": "<bot>"}`, the owner changes the
  bot before this step, or turns it off with `null`. The conversation in
  progress keeps the one it started with, also after "restart", and the next
  one starts with the new one.

## What only the WhatsApp-only scenarios add

A shared scenario is rejected if it uses any of this.

- **More orders**:
  - `{"type": "cancel_answers"}`: cancelling deletes the answers of the point,
    only when the point of the conversation exists.
