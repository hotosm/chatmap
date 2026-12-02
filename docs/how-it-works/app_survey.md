# Feature spec — Survey in the app

`chatmap-app` asks the map's survey questions after each Point, as the WhatsApp
bot does in [first_time_mapping_flow.md](first_time_mapping_flow.md), but
without the bot's tutorial. To support it, the bot's configuration gains
**channels**: the owner decides whether the bot works on WhatsApp, in the app,
or in both.

This document continues [bot_setup.md](bot_setup.md) (how the owner configures
the bot), [map_contributions.md](map_contributions.md) (who contributes from the
app and how they are authorized) and
[offline_contributions.md](offline_contributions.md) (how the app captures and
uploads without signal).

## Purpose

Let a map's owner collect survey answers for the Points mapped with the app,
not only for those mapped through WhatsApp, including when the mapper has no
signal.

## Scope

**In scope**

- Channels in the bot's configuration (WhatsApp and App), how they are stored,
  and the rules for turning the bot on depending on them.
- The bot's configuration available for every map, including maps not linked to
  WhatsApp.
- New API v2 endpoints for the bot's configuration, used by the web. The v1
  endpoints stay unchanged.
- What unlinking a map does to the bot.
- Asking the survey in the app after each Point: when it starts, no skipping,
  and resuming an interrupted survey.
- The step of every Point stored on the phone, with "Continue without media" and
  resuming on every map, with a survey or not.
- Keeping the survey questions on the phone, refreshed with the list of maps.
- Uploading each answer, its states, and what happens when the configuration
  changes while people are mapping.
- Showing the answers in the history of the Upload screen.

**Out of scope / deferred**

- The bot's tutorial in the app (greeting, location, media and closing
  messages). The app keeps its own capture controls.
- Skipping the survey, always or as an owner setting (Decision 15).
- Editing an answer (Decision 22).
- Keeping answers that were answered before the bot was turned off but arrive
  after it (Decision 20).
- Moving `maps.bot_active` to a table of the bot's module.
- Configuration that belongs to a single channel, such as WhatsApp's max
  attempts or a future "can skip" for the app, and where it is stored.
- Channels other than WhatsApp and App.
- Any change to the WhatsApp flow beyond whether it runs.

## Vocabulary

| Term | Meaning |
|---|---|
| **Survey** | The map's survey questions: the `single_choice` and `free_text` rows of `bot_configured_messages`, in `position` order (see [bot_setup.md](bot_setup.md)) |
| **Steps** | The WhatsApp messages that guide the creation of a Point: `start`, `location`, `media`, `end`, and the max attempts message |
| **Channel** | Where the bot talks to mappers: `whatsapp` or `app` |
| **Effective channels** | The map's stored channels, or only `whatsapp` if it has none, without `whatsapp` if the map isn't linked to WhatsApp |
| **Survey map** | For the phone, a map whose stored copy of the survey has at least one question |
| **Step of a Point** | What the Point has reached, stored on the phone: `located` (it has its location; the media can still be attached or skipped), `answering` (its questions are being answered) or `done` |
| **Point in progress** | A Point on the phone whose step isn't `done`, on any map |

## The bot's configuration

`maps.bot_active` keeps its meaning: whether the bot can write. It decides
nothing else. The channels say where it writes.

| `bot_active` | Effective channels | On WhatsApp | In the app |
|---|---|---|---|
| Off | Any | The bot doesn't write | No questions |
| On | WhatsApp and App | Steps and survey | Survey |
| On | App | The bot doesn't write; messages still become Points | Survey |
| On | WhatsApp | Steps and survey | No questions |

The survey is shared by every effective channel: there are no questions for a
single channel. The steps belong to WhatsApp.

### Storage

A new table, one row per map and enabled channel. It is owned by the bot's
store module, which declares its foreign key to `maps`; nothing is added to
`db.py`.

| Column | Meaning |
|---|---|
| `map_id` | FK to `maps.id`, `ON DELETE CASCADE` |
| `channel` | `whatsapp` or `app` |

The primary key is `(map_id, channel)`.

- The rows are **written on every save through the v2 routes**, with the bot on
  or off. The owner can configure everything with the bot off and turn it on
  later.
- They are **read only when the bot is on**. With the bot off nothing is asked
  anywhere, so nothing needs them.
- **A map without rows has only WhatsApp**, which is how every bot works today.
  That covers the maps whose bot is already configured, the maps saved through
  the v1 routes (which don't know the channels and write no rows), and a new
  linked map. No data migration is needed.
- Saving through the v1 routes leaves a map's rows as they are.

The setup page shows each map's channels:

| Map | What the page shows |
|---|---|
| Linked to WhatsApp | Its channels, both ticks editable. A map without rows shows WhatsApp ticked and App unticked |
| Not linked | App ticked and WhatsApp unticked, both locked |

"Locked" means the tick can't be changed. A map that isn't linked never becomes
linked again: unlinking is final, and linking WhatsApp again creates a new live
map (`get_or_create_live_map` in `db.py`). So the lock takes nothing away.

### Rules for saving and turning the bot on

These replace the "when active" tier of
[bot_setup.md](bot_setup.md#botsetup-validation-rules) for the v2 routes, and
add channel rules. The rules of that document not listed here are unchanged.

**Always, with the bot on or off**

| Rule |
|---|
| At least one channel |
| `whatsapp` only on a map linked to WhatsApp |
| Every survey question has its text; a single choice question has 2 to 10 options; a free text question has none (unchanged) |
| Every survey question has its incorrect answer message, **only when `whatsapp` is among the channels** |

**Only when `bot_active` is on**

| Channels | Rule |
|---|---|
| Include `whatsapp` | `start`, `location`, `media` and `end` have text; `media` and `location` have their incorrect answer message; the max attempts message and its two options are filled (unchanged) |
| Don't include `whatsapp` | At least one survey question |

The app never receives the incorrect answer message. A single choice question
only offers its valid options, and a free text question has no wrong answer.

### The setup page

- The bot button appears on every map in the map list, not only on linked maps.
- The page uses the v2 routes (see Contract).
- Two ticks, **WhatsApp** and **App**, above the steps. Unticking WhatsApp hides
  the steps and the incorrect answer message of each question. They are hidden,
  not deleted: the page keeps them loaded and sends them on save, as it does
  today with every message it has.
- On a map not linked to WhatsApp, both ticks are locked (see Storage), with a
  line saying why: *This map isn't linked to WhatsApp.*
- The survey section says where it is asked, for example: *Asked on: WhatsApp,
  App.*
- Applying a template copies the messages and the questions, but neither the
  channels nor `bot_active` (as in Decision 12 of [bot_setup.md](bot_setup.md)).
- A map is a template candidate if its stored configuration passes the rules for
  turning the bot on with its own channels (only WhatsApp if it has no rows),
  whether or not the map is still linked: the bot of an unlinked map is the
  usual start for the next one. A map with only survey questions and App
  counts. The page leaves out the map being configured, as today.

### Unlinking a map

| Before unlinking | After |
|---|---|
| Bot on, `app` among the channels, at least one question | Stays on. The app keeps asking |
| Bot on, only `whatsapp` (including a map without rows) | Off. Otherwise the app would start asking a survey the owner had kept out of it |
| Bot on, no questions | Off. There is nothing to ask |
| Bot off | Stays off |

The channel rows aren't touched: once the map is unlinked, the effective
channels lose `whatsapp` anyway. The unlink route is in API v1, so this change
is an exception to A2 of [map_contributions.md](map_contributions.md) (see
Decision 8). The reason the route gives today for turning the bot off ("leaving
bot_active set would strand it on a map that no longer receives anything") no
longer holds: the map still receives answers from the app, and its setup page
is now reachable.

### WhatsApp

The bot processes a device's messages when its live map has the bot on **and**
`whatsapp` among its effective channels. Otherwise the bot doesn't write, and
the device's messages still become Points through the live pipeline, as with
the bot off today. When the bot runs, the flow is the one in
[first_time_mapping_flow.md](first_time_mapping_flow.md), and it asks the same
survey.

## Behavior in the app

### Flow

```mermaid
flowchart TD
    L["The user shares the location"] --> M["Point in progress, located: it has its location"]
    M -->|"media attached"| S{"Does the Point have questions?"}
    M -->|"Continue without media"| S
    S -->|"no"| E["Done: the user can share another location"]
    S -->|"yes"| Q["Answering: the next question is asked"]
    Q --> A["The user answers"]
    A -->|"questions left"| Q
    A -->|"last answer"| D["Done: the user can share another location"]
```

1. The user shares the location. The Point goes into the queue and is uploaded
   as today.
2. On any map, the Point is in progress with the step `located`. The location
   button stays disabled, and the bar offers the camera, the microphone and
   **Continue without media**.
3. When the media is attached, or the user taps Continue without media, a Point
   without questions is done, and the user can share another location. A Point
   with questions goes on to `answering`, and the app asks the first question as
   a message on the Upload screen.
4. A single choice question lists its options inside its own message, each with
   a circle and its number, counting from 1 as the bot numbers them on WhatsApp.
   Tapping one answers it at once, and the answer appears as a message with the
   number and the option, for example *1. Building*. While the question waits,
   the bar below is disabled, so the user can't share another location in the
   middle of the survey. A free text question uses the text field. Sending is
   disabled while the field is empty, and any other text is kept as typed, as on
   WhatsApp (Decision 2 of [bot_setup.md](bot_setup.md)).
5. Each question says which one it is among the Point's, as *Survey · 1 of 3*.
   Each answer appears under its question with the time it was given and its
   own mark, and goes into the queue right away, without waiting for the end of
   the survey. A single choice question that was answered keeps listing its
   options, with the one chosen marked and the others quieter, and none of them
   can be tapped again. It is so in the queue and in the history alike, since the
   options travel with the answer.
6. After the last answer the survey is done, the Point stops being in progress,
   and the user can share another location on that map.

**The survey starts when the Point's data is loaded in the app**, not when the
server receives it. Without signal it starts right away.

**No skipping.** While a Point is in progress, the user can't map another Point
on that map. They can go to another map and map there.

**Opening a map** leaves the last messages in view, not the first ones. The chat
is kept at its end while it loads, as the history arrives in several steps, until
the user loads older points.

**Resuming.** The step of each Point is stored on the phone, on every map. If the
user is interrupted at any step (leaves the screen, goes back to Home, closes the
app, the phone turns off), opening that map again shows the same step: the media,
with Continue without media, or the first question not answered yet. Answers
already given aren't asked again.

**Each Point uses the questions the phone had when its location was shared.**
If the copy changes during a survey, that Point keeps its questions, and the new
ones apply from the next Point. New questions are never asked about Points
already mapped.

A map whose copy has no questions (bot off, App not among its effective
channels, no survey, or the phone never got it) isn't a survey map. Its Points
have the location step, with Continue without media, and are done after it. The
rest of the flow is the one in [offline_contributions.md](offline_contributions.md).

### The survey on the phone

The questions come in "my maps" (`GET /v2/maps`, see Contract), each map with
its own, so they are refreshed at the same moments as the list: when Home is
opened while online, when the connection comes back, and with pull-to-refresh.
As with the list, the response replaces the stored copy, and a failed refresh
keeps the last one. After joining a map, its questions arrive with the refresh
that runs when Home opens; a Point mapped before any refresh succeeds has no
survey.

What the phone stores:

| Data | Detail |
|---|---|
| The survey of each map | Per question: id, kind, text and options, in order. Replaced on every refresh |
| The questions of each Point in progress | The copy the map had when the location was shared |
| The step of each Point | `located`, `answering` or `done`, for every Point, with a survey or not. A Point queued before the update is `done` |
| Each answer | Question id, question text, answer, the time it was given, the number of the option chosen (single choice only), state and, if it has one, the reason it wasn't saved |

### Answer states

Answers are uploaded after the Point is created, with the id the server
returned, and after its media if it has one (Decision 23). If the Point is
rejected, they aren't attempted. If the media is rejected, they are still sent.

```mermaid
stateDiagram-v2
    [*] --> Pending: answered
    Pending --> Pending: no response or 5xx, retried
    Pending --> Uploaded: 201
    Pending --> Rejected: 403 or 422
    Pending --> Ignored: 409, the survey was closed
```

| What the user sees | Meaning |
|---|---|
| **Pending** (clock icon) | The answer is only on the phone, or it was sent and there was no response |
| **Uploaded** (check icon) | The server has it |
| **Rejected** (red exclamation icon) | The server won't store it, with its reason. An ignored answer shows as rejected with the reason *The survey for this map was turned off.* |

The marks are Bootstrap Icons in the quiet gray of the time, as in a chat; only
the rejection is red. The same three icons mark the location and the media.

A queue item leaves the queue when the Point is created, its media is uploaded
or it has none, its step is `done`, and every answer is uploaded, rejected or
ignored. The notice shown when a map leaves the list
counts the Points that still had something to send, so a Point with pending
answers counts too.

### When the configuration changes while people are mapping

The API looks only at the map's state when an answer arrives: the bot is on and
`app` is among its effective channels. It doesn't compare question versions,
answer times, or whether the survey is complete (Decision 20).

| Situation | What the user sees | What happens to the answers |
|---|---|---|
| The owner edits, adds or deletes a question | They keep answering that Point's questions | Saved with the question text the user saw |
| The owner deletes every question, with the bot on and App enabled | Same | Same |
| The owner turns the bot off or removes App (including an unlink that turns the bot off) | When an answer is ignored, every survey in progress on that map ends with the notice *The survey for this map was turned off. You can keep mapping.* A Point still on its location step keeps it without questions: the media can still be attached or skipped, and then it is done. The phone clears its copy of that map's survey until a refresh brings another | That answer and the following ones aren't saved. What was already saved stays, and so do the Point and its media |
| Same, while the phone has no signal | The phone keeps asking until a refresh or an ignored answer tells it | Decided when each answer arrives: ignored if the survey is still closed, even if it was answered before; saved if the owner turned it back on in the meantime |
| The user loses access to the map | As today: the map leaves the list, with a notice, and the user goes back to Home | The map's queue items are deleted, and their surveys with them |
| The Point is rejected (403, 404 or 422) | The survey ends; the user can map another Point | Not attempted |
| The media is rejected | The survey goes on | Not affected |

### History

The history of the Upload screen shows each Point's answers under it, each one
next to its question, and they can't be edited. The order of a Point's answers
isn't guaranteed (the server keeps them as a JSON object, whose keys don't keep
their order); what matters is that each answer is shown with its question.
Each question keeps saying which one it is, as *Survey · 1 of 3*, counted from
the Point's answers: the server keeps no list of a Point's questions, so how many
answers it has stands for how many questions, and the place of each answer among
them for which one it is. The answers go in the order they were given when every
one says when, and otherwise in the order the server gives them. A survey that
was left half answered counts only the answers that were saved.
Each answer shows the time it was given, as the location and the media do, and
an answer that has none shows only its mark. The answer to a single choice
question shows the number of its option before it, as it did when it was given,
and one stored without it (from the bot, or from before this existed) shows
only the option. Offline, as today, only what is in the queue is shown, with its
answers.

### Other cases

| Situation | Observable result |
|---|---|
| An app build from before this feature | It ignores the `survey_questions` field. No survey, and the rest works as before |
| Queue items captured before updating the app | They have no stored questions, so they get no survey |
| An answer retried after its response was lost | The same answer is stored again under the same question id. Responds 201 |
| An answer to a question the owner deleted | Saved with the question text the user saw |
| A map linked to WhatsApp with only App | The bot doesn't write on WhatsApp. What mappers send there still becomes Points |
| A map saved through the v1 routes | Its channels don't change. Without rows, it has only WhatsApp, as today |

## Contract

The routes follow the shape of API v2: what belongs to a map hangs from
`/maps/{map_id}` (like `keys` and `invitations`), what belongs to a Point hangs
from `/points/{point_id}` (like `media`), and each resource has its own module.
The templates don't depend on the map being configured, so they hang from
`/bot`. The `survey_` prefix keeps the questions and the answers from sharing a
name.

The contributor's declared capabilities
([map_contributions.md](map_contributions.md), A1) grow by two: reading the
survey of their maps and uploading answers to their own Points.

| Operation | Module | Who | Observable effect |
|---|---|---|---|
| `GET /v2/maps` (modified) | `api/v2/routes/maps.py` | As today | Each map adds `survey_questions`: its survey, in order, each with `id`, `kind` (`single_choice` or `free_text`), `prompt` and `options` (empty for free text). It never includes the incorrect answer message. The list is empty if the bot is off, `app` isn't among the effective channels, or there is no survey |
| `GET /v2/maps/{map_id}/points` (modified) | `api/v2/routes/points.py` | As today (contributor) | Each Point adds `survey_answers`: a list of `{question, answer, answered_at, option_number, options}`, empty if it has none. `answered_at` is the time the phone gave, `option_number` the position of the option chosen, counting from 1, and `options` the list the user saw with that question; each is `null` for an answer stored without it. The order isn't guaranteed |
| `POST /v2/points/{point_id}/survey-answers` (new) | `api/v2/routes/survey.py` | Owner or contributor, only on their own Points (the same rule as the media route) | Body `{question_id, question, answer, answered_at, option_number, options}`: the question's id, the text the user saw, the chosen option's label or the typed text, and, optionally, the time the phone answered it (with a time zone) and, for a single choice question, the position of the option chosen, counting from 1, and the list of options the user saw (at most 10). The answer is still the text of the option, as the bot stores it; the number and the list are only shown with it. Stores it in `survey_responses` for the Point's map. It doesn't check the question against the current configuration. **201** stored, returning `{point_id, question_id, question, answer, answered_at, option_number, options}`; it replaces an earlier answer to the same question id, which only happens on a retry, since the app doesn't edit. **403** the Point doesn't exist or isn't the sender's. **409** the survey is closed: the bot is off or `app` isn't among the map's effective channels; nothing is stored. **422** a field is missing or empty, `answered_at` has no time zone, `option_number` isn't a whole number from 1, or `options` has more than 10. **503** the storage doesn't answer |
| `GET /v2/maps/{map_id}/bot` (new) | `api/v2/routes/bot.py` | Owner (session) | `{is_live, bot_active, channels, messages, max_attempts_messages}`. `is_live` tells the page whether the map is linked to WhatsApp, to lock the ticks. `channels` are the map's effective channels; if that leaves none, `["app"]`, which is what saving will store. **401** without a session. **403** the caller isn't the owner. **404** the map doesn't exist. **503** the database doesn't answer |
| `PUT /v2/maps/{map_id}/bot` (new) | `api/v2/routes/bot.py` | Owner (session) | Body `{bot_active, channels, messages, max_attempts_messages}`. Applies the rules above. Replaces the messages as the v1 route does, writes the channel rows, and returns the same shape as `GET`. **422** a rule fails. The other codes as `GET` |
| `GET /v2/bot/templates` (new) | `api/v2/routes/bot.py` | Owner (session) | `{templates: [{id, name}]}`: the owner's maps that are template candidates (see The setup page), wrapped like the other v2 lists. **401** without a session. **503** the database doesn't answer |
| `GET`/`PUT /map/{map_id}/bot/` and `GET /bot/templates` (v1) | `main.py` | Unchanged | They keep working as today for whoever uses them. They don't read or write the channels |
| `PUT /map/{map_id}/unlink/` (v1, modified) | `main.py` | Owner (session) | Applies the unlinking table instead of always turning the bot off |

```json
{
  "maps": [
    {
      "map_id": "…",
      "map_name": "Sidewalks",
      "role": "contributor",
      "nickname": "ana",
      "survey_questions": [
        {"id": "3f1c…", "kind": "single_choice", "prompt": "Condition of the place?", "options": ["Good", "Fair", "Bad"]},
        {"id": "8a72…", "kind": "free_text", "prompt": "Any comment?", "options": []}
      ]
    }
  ]
}
```

`POST /v2/points/{point_id}/survey-answers`:

```json
{"question_id": "3f1c…", "question": "Condition of the place?", "answer": "Good"}
```

A Point in `GET /v2/maps/{map_id}/points`:

```json
{
  "id": "9f2c…",
  "time": "2026-10-20T14:03:11Z",
  "latitude": -34.6037,
  "longitude": -58.3816,
  "message": null,
  "media": null,
  "survey_answers": [
    {"question": "Condition of the place?", "answer": "Good", "answered_at": "2026-10-20T14:06:02Z", "option_number": 1, "options": ["Good", "Fair", "Bad"]},
    {"question": "Any comment?", "answer": "There is a pothole", "answered_at": "2026-10-20T14:06:31Z", "option_number": null, "options": null}
  ]
}
```

## Compared with what exists

**Already works**

| Need | Where |
|---|---|
| Survey questions with ids that survive edits | `bot_configured_messages` (`chatmap-api/store/bot_configured_messages_store.py`) |
| Storing answers: keeps the question text, a retry doesn't duplicate, and old questions are accepted because it doesn't check the current configuration | `SurveyResponsesStore.add_response` (`chatmap-api/store/survey_responses_store.py`) |
| Reading a Point's answers for the history | `SurveyResponsesStore.responses_for_points` |
| Showing the answers on the web map and in the exports | `map_response` and the export routes in `chatmap-api/main.py` |
| "Only on your own Points" | `MediaStore.uploader_of`, used by the media route |
| Messages from a device the bot doesn't process still become Points | `chatmap-api/stream.py` |
| The location button is disabled while a Point waits for its media | `MessageInputBar` (`chatmap-app/src/components/map/InputBar.tsx`) |

**Changes**

| What | Today | Change |
|---|---|---|
| Bot configuration routes and validation | v1 routes in `chatmap-api/main.py`; `BotSetup` in `chatmap-api/schemas.py` | New v2 routes and schema with the channel rules. The v1 ones stay unchanged |
| Devices the bot processes | `Devices.devices_with_active_bot` (`chatmap-api/conversation_engine/device.py`): live map with the bot on | Also requires `whatsapp` among the effective channels: a `whatsapp` row, or no rows |
| Unlinking | `unlink_map` (`chatmap-api/main.py`) always turns the bot off; covered by `test/api_tests/test_map_unlink.py` | The unlinking table |
| "My maps" | `chatmap-api/api/v2/routes/maps.py` | Adds `survey_questions` |
| "My Points on a map" | `chatmap-api/api/v2/routes/points.py` and `store/points` | Adds `survey_answers` |
| Storing and reading answers | `SurveyResponsesStore` (`chatmap-api/store/survey_responses_store.py`) keeps the question text and the answer | Also keeps the time the phone gave, the number of the option chosen and the options the user saw, and `responses_for_points` returns them only when asked, so the v1 routes keep their shape |
| Bot button in the map list | Only on live maps (`chatmap-ui/src/pages/mapList/index.jsx`) | On every map |
| Setup page | `chatmap-ui/src/pages/botSetup` and `utils/botSetup.js`, calling the v1 routes | Channel ticks, hidden steps and error messages, the v2 routes, the same rules as the API |
| Open Point | In memory only (`chatmap-app/src/queue/open.ts`); lost when the user leaves the screen or the app closes (Decision 18 of [offline_contributions.md](offline_contributions.md)) | Replaced by the step of each Point, stored on the phone on every map (Decision 28). `open.ts` is removed |
| Queue cleanup | `COMPLETE` and `PENDING_WORK` (`chatmap-app/src/queue/store.ts`) only look at the Point and its media | Also the survey and its answers. A created Point with its media uploaded would otherwise leave the queue mid-survey |
| Sending the queue | `SyncEngine` (`chatmap-app/src/sync/engine.ts`) sends Points and media | A third kind: answers, after the media |
| Refreshing the maps | `fetchMaps` and `replaceMaps` (`chatmap-app/src/contributor/maps.ts`, `chatmap-app/src/storage/maps.ts`) | Also read and store each map's survey, in the same transaction |
| Upload screen | `chatmap-app/src/app/map/[id].tsx`, `InputBar.tsx` (the text field is read-only), `PointEntry.tsx`, `useEntries.ts` | Questions, the options listed inside a single choice question, free text, Continue without media, answers in the history, status icons, more space between messages |

**New**

- The channels table, created empty.
- `api/v2/routes/bot.py` and `api/v2/routes/survey.py`, with their schemas.
- On the phone: a migration for the survey of each map, the questions and step
  of each Point in progress, and the answers.

**Nothing breaks**

- Maps with a configured bot have no channel rows, so they keep only WhatsApp
  and nothing changes for them until the owner adds App.
- The v1 bot routes keep working as today.
- On a map without a survey, the app's flow is the current one, plus Continue
  without media and resuming the location step.
- App builds from before this feature ignore the new field.
- Queue items captured before the update have no stored questions, so they get
  no survey, and their step is `done`.
- The WhatsApp flow doesn't change on maps with the WhatsApp channel.

## Decisions

1. **`bot_active` only says whether the bot can write; the channels say
   where.** Off means nothing is asked anywhere, in the app included.
   *Discarded:* asking the survey in the app regardless of `bot_active` (turning
   the bot off wouldn't stop the app, and a survey being drafted with the bot off
   would reach the phones); letting `bot_active` govern the app and relaxing the
   rules without channels (a linked map would send blank WhatsApp messages, since
   its steps would be empty); a second switch only for the app's survey.
2. **Channels belong to the whole bot, not to each message.** The steps are
   WhatsApp's and the survey is shared. *Discarded:* a channel on each message
   (the steps depend on each other: a location message only in the app would
   leave the WhatsApp mapper with a bot waiting for coordinates it never asked
   for, and nobody needed a question for one channel only).
3. **A list of channels, not an "only app" boolean.** *Discarded:* the boolean,
   which names an exception and stops making sense with a third channel. A new
   channel still needs its own flow and rules; the list only spares changing the
   shape of the configuration. *Accepted cost:* a new state, WhatsApp only, that
   unlinking has to handle.
4. **The channels have their own table, one row per channel, and
   `maps.bot_active` stays where it is.** *Discarded:* one bot table with
   `bot_active` and a list of channels, because configuration that belongs to a
   single channel would end up as columns empty for the others; moving
   `bot_active` now, which adds a data migration and one more change in API v1,
   and isn't needed for this feature.
5. **The list can't be empty.** Turning the bot off is `bot_active`'s job.
   *Discarded:* an empty list meaning off, which would be two ways of saying the
   same thing.
6. **The incorrect answer message is required only when `whatsapp` is among the
   channels.** In the app a single choice question can't be answered wrong, and
   a free text question has no wrong answer.
7. **A map not linked to WhatsApp has the bot's configuration, with App locked
   on.** An unlinked map never becomes linked again, so the lock takes nothing
   away, and an owner whose mappers only use the app can configure a survey.
8. **Unlinking keeps the bot on when the app still has something to ask.** The
   change is in a v1 route, as an exception to A2 of
   [map_contributions.md](map_contributions.md). *Discarded:* turning the bot off
   as today (the app's survey would stop without anyone noticing); moving the
   unlink route to v2 (not justified by a one-rule change).
9. **New API v2 endpoints for the bot's configuration; the v1 ones stay
   unchanged.** The web moves to v2. It respects A2, and the validation and the
   templates change anyway. *Discarded:* adding the channels to the v1 routes,
   which breaks A2 and grows `main.py`; removing the v1 routes, since the API is
   versioned and v1 keeps working for whoever uses it.
10. **Templates don't copy the channels.** The template carries the content;
    how each map is used is that map's decision, as with `bot_active`.
11. **A map without channel rows has only WhatsApp.** It is how every bot works
    today, so it covers the existing maps without a data migration, keeps the v1
    routes working without touching them, and makes WhatsApp the default of a new
    linked map. Nothing changes for a map until its owner adds App.
    *Discarded:* a migration giving existing maps their channels (needless with
    this rule, and a map saved through v1 later would still have no rows);
    WhatsApp and App as the default (new questions would reach the map's app
    contributors without the owner choosing it). *Accepted cost:* the owner of a
    new linked map has to tick App to use the app.
12. **The channels are written on every save through v2, with the bot on or
    off.** The owner can configure everything with the bot off and turn it on
    later.
13. **The survey starts when the Point's data is loaded on the phone**: the
    location plus the media, or Continue without media. *Discarded:* waiting for
    the server to receive the Point, which without signal could take hours.
14. **Continue without media, on every map.** The user can always go on
    without media: they may only want to put Points on the map. On a Point with
    questions it leads to them; on one without, the Point is done. *Discarded:*
    no survey without media (it opens a hole: not attaching media would skip the
    survey); media mandatory on survey maps (it traps whoever can't or won't
    attach media, including someone who denied the camera and microphone
    permissions); the button only on survey maps (on any other map, the only way
    to go on without media was leaving the screen).
15. **No skipping.** The user can't map another Point on that map until the
    survey is done. *Discarded:* always allowing it (the owner couldn't require
    answers); an owner setting to allow it (one more option to configure and a
    button in the app; it can be added later without breaking anything, since
    existing maps would stay without skipping). *Accepted cost:* a hurried mapper
    may answer anything to keep going. The owner can soften it with options such
    as "Don't know" or "Other".
16. **An interrupted Point is resumed, on every map.** Being interrupted isn't
    deciding to skip, neither the media nor the questions. It revisits Decision 18
    of [offline_contributions.md](offline_contributions.md): the step of each
    Point is stored on the phone (Decision 28). *Discarded:* treating an
    interruption as a skip; resuming only on survey maps (leaving the screen
    would lose the media step of every other Point).
17. **The questions are refreshed with the list of maps.** *Discarded:* before
    each Point (it would wait on the server right when the user maps, and with
    bad signal it falls back to the old copy anyway); when entering a map (the
    user goes through Home, which has just refreshed); a manual button (the
    mapper would have to remember it). *Assumption:* the owner sets up the survey
    before the field work, not during it.
18. **A Point keeps the questions the phone had when its location was shared.**
    Old questions are answered and saved with their text. *Discarded:* switching
    to the new questions in the middle of a survey.
19. **Each answer is uploaded without waiting for the end of the survey.** The
    answers of a user who never comes back still reach the map.
20. **The API decides by the map's state when the answer arrives**: the bot is
    on and `app` is among the effective channels. *Discarded:* comparing the
    answer's time with the time the survey was closed (it needs the phone's
    clock, a closing time per map, and is still imprecise if the bot is turned
    off, on and off again); comparing versions of the questions (a typo fix would
    discard a day of offline work). *Accepted cost:* answers given offline before
    the owner turned the bot off, and arriving after, are ignored. It is unlikely
    in practice; it is revisited if it happens.
21. **After an ignored answer, the app ends the surveys in progress on that map
    and clears its copy of the survey.** Otherwise it would keep asking on every
    new Point, and every answer would be ignored again. A Point still on its
    location step keeps it, without questions: closing the survey ends the
    questions, not the media.
22. **The answers are shown in the history and can't be edited; their order
    isn't guaranteed.** *Discarded:* hiding them (what the user just answered
    would disappear from the screen); editing (another flow, and what is
    captured in the app is immutable).
23. **A Point's answers are uploaded after its media.** *Accepted cost:* a heavy
    media upload delays its Point's answers, as it already delays the items
    behind it in the queue.
24. **The routes follow the shape of API v2.** The bot's configuration hangs
    from the map, the answers from the Point, and each resource has its own
    module. The templates hang from `/bot` because they are the owner's maps, not
    something of the map being configured. *Discarded:*
    `/v2/maps/{map_id}/bot/templates`, which would tie the list to a map it
    doesn't depend on.
25. **Each answer carries the time the phone gave it.** The phone records it
    when the user answers, and it travels in the answer, as the capture time of a
    Point and of its media do (Decisions 6 and 13 of
    [offline_contributions.md](offline_contributions.md)). The server keeps it
    with the answer, in the same JSON entry that holds the question and the text,
    and the history returns it, so the time is the same in the queue and after the
    Point leaves it. It is for showing only: the API still decides whether to store
    an answer by the state of the bot when it arrives (Decision 20), never by this
    time. It is optional: an answer given by the WhatsApp bot, or stored before
    this existed, has none and shows no time. *Discarded:* showing the time only
    while the Point is in the queue (it would disappear when the Point is read
    back from the server); using the Point's time for its answers (it is not when
    they were given).
26. **The options of a single choice question are listed, numbered, inside its
    message, and the answer shows the number of the option.** It is how the bot
    asks it on WhatsApp, and the user taps instead of typing the number. The
    number travels with the answer, in the same entry as the time, and the history
    returns it, so it is the same in the queue and after the Point leaves it. The
    options the user saw travel too, kept like the text of the question since the
    owner may edit it later, so an answered question keeps listing them, with the
    chosen one marked and none of them tappable, in the queue and in the history
    alike. Both are for showing only, as the time is: the answer is still the text
    of the option, as the bot stores it, so the answers of both channels read alike
    on the map. They are optional: an answer from the bot, or stored before this
    existed, has neither, and shows only its text. *Discarded:* options as buttons in the bar below (the question and
    its answer end up in different places, and the bar can't show the number the
    answer had); showing the number only while the Point is in the queue (it
    would disappear when the Point is read back from the server); storing the
    number inside the answer text, such as *1. Building* (the answers of the app
    would not match those of the bot).
27. **In the history, which question it is and how many there are are counted
    from the Point's answers.** While the Point is in the queue, the label comes
    from the questions it kept, which is exact. Once the server gives it back,
    there is no list of questions, so the answers stand for it. It needs nothing
    more in the API and the label does not disappear when the Point leaves the
    queue. *Discarded:* storing the position and the total with each answer (exact
    even for a survey left half answered, but one more field in the API and the
    spec for a label); showing only *Survey* in the history (the label would
    appear and disappear by itself). *Accepted cost:* a survey left half answered
    shows a smaller total in the history than it showed in the queue, and answers
    without a time can take a place that is not the one they had.
28. **Every Point stores the step it reached: `located`, `answering` or
    `done`.** The steps are named by what the Point has, not by what it waits
    for. Each one is a place where the Point can stay, and the app shows
    something different on each: the media controls with Continue without media,
    the next question, or the free bar. Whether the Point has media is not a
    step: `media_uri` says it, and a Point past `located` without media skipped
    it. Attaching the media writes the media and the step in the same statement,
    so one is never stored without the other. *Discarded:* a step only for the
    Points of survey maps (any other Point lost its media step when the user left
    the screen); steps for having media and for skipping it (the Point never stays
    on them, they would repeat `media_uri`, and the end would be split in three
    values); naming the steps by what the Point waits for, such as `media`.

## Open questions

None at the time of writing.
