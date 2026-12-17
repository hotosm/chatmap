# App architecture — modules for the rewrite of `chatmap-app`

## Purpose

How the rewritten `chatmap-app` is split into modules, and why.
[app_behavior.md](app_behavior.md) says *what* the app does; this document
says *where* each part of it lives. Operations are named, not coded: names
and arguments here describe the interface, not its final spelling.

## Principles

**Deep modules.** A module is worth having when its interface is small
compared with what it does behind it. "Record this answer" is one call; saving
it, sending it, retrying, and handling a rejection all happen inside. The
current app does the opposite in several places: one exported function per SQL
statement, a sync engine wired with seventeen functions, screens that know
step names and HTTP statuses. Each of those makes the caller carry knowledge
that should have stayed inside.

**Every decision lives in one module.** Which step the mapping is at, how a
server answer is classified, how the chat is ordered: each is decided in
exactly one place, and nobody else repeats it.

**Each module owns its data.** Only the owner reads or writes its tables and
files. Other modules ask it through its interface. A foreign key to another
module's table is declared by the module that holds the reference.

**Problems are designed away, not handled.** The current app has code that
exists only to work around its own design: the server's point id copied into
several tables, with a trick so the point does not flicker, merging two tables
by timestamp, keeping two flows in step.
The design below removes the cause, so that code is not needed.

**A pure core.** The decisions that matter most (the conversation and how the
chat is put together) are pure functions: no database, no network, no clock,
no screen. Ids and times come in as arguments. They are the easiest code to
test, and they hold most of the behavior.

## Rules every module follows

1. Dependencies only point down the map below. No module calls one above it;
   it raises an event instead (see [Events between modules](#events-between-modules)).
2. No module touches another module's tables or files.
3. HTTP statuses never leave the API client.
4. Screens make no domain decisions: they show what they are given and pass on
   what the mapper did.
5. Nothing reads the clock or makes an id inside the pure modules.

## Map

```
 Screens ───────────── Capture
    │
    ├── Maps ◄───────────┐
    │                    │
    └── Mapping ─────────┤
          │  │  │        │
          │  │  └──► Conversation (pure)
          │  └─────► Timeline (pure)
          ├────────► Points ──► Outbox ──┐
          └────────► History ────────────┤
                                         ▼
                     Connectivity ◄── API client
                                         │
         every module with data ──► Storage
```

- **Pure:** Conversation, Timeline.
- **With data:** Mapping, Points (with Outbox inside), Maps, History.
- **Infrastructure:** Storage, API client, Connectivity, Capture.
- **Screens:** map list, scanner, join, map chat.

## Modules

### Conversation (pure)

**Does:** decides what happens with each thing the mapper sends: what the bot
answers, what gets recorded, and what the screen may offer next. It is the
only module that knows which step the mapping is at.

**Interface**

- `startConversation() → a conversation that has not begun`
- `step(conversation, input, current bot) → new conversation, messages,
  orders, bubble, and which option of the max attempts recovery was chosen`
- `allowed(conversation, current bot) → what the screen may offer now`

The current bot is the one the map has now, or none for a map without a bot. A
conversation in progress follows the bot it started with; the current bot
starts the next conversation, and a restart.

**Inputs:** a text, a location (with the local id the new point would take), a
media file, "continue without media", the choice of an option (naming the
question it answers, so a late or double tap cannot answer another one), and
the choice of cancel or restart.

**Outputs**

- *Messages* the bot sends: a text, a survey question (with its options), the
  max attempts message with its two options.
- *Orders* for the point, each naming it by its local id: create it, attach the
  media, record an answer, cancel the answers, finish it. Creating and
  attaching carry no data: Mapping adds the coordinates or the file from the
  input it gave, and the survey from the bot of the conversation.
- *Bubble:* what the chat shows for what the mapper sent: the message, the
  message marked "not saved" (a location or a file the bot did not use), or
  nothing (what is ignored).
- *Recovery choice:* 1 (cancel) or 2 (restart) when the mapper chose in the
  recovery, by tapping or by typing the number; otherwise nothing. Mapping
  uses it to show the choice without reading the text itself.

**Hides:** the steps, the count of mistakes and when it resets, how "2" is read
as an option, the max attempts recovery, which bot a conversation in progress
follows, a text with only spaces being ignored, and how a map without a bot
behaves (location first, then media or none, no texts, no mistakes).

**State:** self-contained. It holds the bot the conversation follows, the
step, the count of mistakes, which questions are answered, and the id of the
point. It never asks another module where things are.

**Tested by:** the scenarios of `conversation-scenarios/`, with every input
frozen to show that nothing is changed, and a few direct cases. The scenarios
shared with the WhatsApp bot run on the server too (see
[Server side](#server-side)).

### Timeline (pure)

**Does:** builds the items of a map's chat.

**Interface:** `buildTimeline({transcript, points, deliveries, history, online,
options_are_tappable}) → items`. Every item has a stable `key`.

**Hides**

- *Order:* points built from the server first, oldest to newest, then the
  transcript in the order it was recorded. Clocks are never compared.
- *Matching:* the transcript names each point by its local id. Points, and
  Mapping after delivery, say which server id that point got; a point of the
  history with that server id is the same point, and is not shown again.
- *Marks:* clock, check or alert for each part, taken from Points while the
  point is there, and a check once Mapping knows it was delivered. Answers
  cancelled by the mapper show with no mark.
- *Media source:* the local file while it is on the phone; after delivery, the
  server's copy; offline, "Not available offline".
- *Notices:* "Tap to load more", offline and error notices, and which question
  can still be tapped (from Conversation's `allowed`).
- *Time:* the messages of the mapper carry the time they were sent: the time
  Mapping recorded for an entry of the transcript, or the time of the point for
  one that comes from the history. The messages of the bot carry none.

**Tested by:** tables of inputs and expected items.

### Mapping

**Does:** is the only thing the chat screen talks to. It runs each input
through Conversation and carries out the result.

**Interface:** `createMapping({storage, points, maps, history, connectivity,
files, now, newId})`, and then:

- `send(map, input) → sent, or not ready`: the inputs are the ones of
  Conversation, with the data of the phone added (the coordinates, the file).
  A map whose configuration has not come yet takes nothing.
- `view(db, map)` and `watch(map, listener) → the chat`: the chat's items, what
  the screen may offer, and whether the map is ready. `watch` gives the chat
  at once, and again after each commit of Storage and each change of History
  and Connectivity.
- `open(map)`, `loadMore(map)` and `close(map)`: the chat's history. Opening
  again is also how the mapper retries when it failed.
- `retry(point)` and `dismiss(map, point)`. Dismissing a rejection and
  discarding a stuck point are the same thing.
- `prune()` and `sweepMedia()`.

**Hides:** inside one transaction for each input, it loads the conversation
state, calls Conversation, saves the new state if it changed, appends to the
transcript, and passes the orders to Points. If anything fails, nothing of the
input is kept. It makes the local id (only for a location) and reads the clock
that Conversation needs. It keeps, for each point it recorded, its server id
and when it was delivered, so the chat keeps recognising it and keeps its
check after the point leaves Points. Through Timeline, it puts together what
`watch` returns.

- *The transcript:* what the mapper sent, what the bot said, and what it did
  not use. A location or a media the bot did not use has no point, and shows
  "not saved"; the media is copied into a folder of its own, so it can be shown
  for 30 days. An answer typed and an answer tapped are written the same way
  (`2. Bad`); cancelling marks the answers of that point as cancelled, so they
  show no mark.
- *What Points tells:* a point delivered is recorded, and History is asked to
  look again; a point rejected ends the conversation that was on it; a survey
  turned off ends the one in progress, finishes its point and has Maps forget
  the bot.
- *What Maps tells:* a bot turned off drops a conversation that has no point
  yet.
- *Pruning:* 30 days after a point is delivered, its conversation and its
  delivery are deleted; messages that belong to no point go 30 days after they
  were sent; then the copies of media that nothing refers to.

**Owns**

- The conversation state of each map.
- The transcript: an ordered log per map of what the mapper sent and what the
  bot said. Each entry has its position, sender and kind, its content, whether
  it was cancelled, and the point it belongs to.
- The server id and the delivery time of each point it recorded.
- The folder of the media that was not used.

All of it refers to `maps (map_id)` and is deleted with the map.

**Depends on:** Conversation, Timeline, Points, History, Maps (for each map's
configuration), Connectivity.

**Tested by:** a fake Points, History, Maps and Connectivity, and Storage on
Node's SQLite.

### Points

**Does:** keeps the mapper's points on the phone until the server has them.

**Interface:** `createPoints({storage, api, files, isOnline})`, and then:

- `createPoint`, `attachMedia`, `recordAnswer`, `cancelAnswers` and `finish`:
  the orders that Conversation produces, with the data Mapping adds to them
  (coordinates, time, file, the question). All take Mapping's transaction.
- `statuses(db, map)`: each point of the map, oldest first, with the state of
  each part and the server's id once it exists. Mapping puts the chat together
  from it and from the transcript, and runs it again on every commit of
  Storage; there is no other way of being told that something changed.
- `retry(db, point)` and `remove(db, point)`. Dismissing a rejection and
  discarding a stuck point are the same thing: the point goes, with its file.
- `onEvent(listener)`: `delivered`, `point_rejected` and `survey_closed`. The
  listener gets the transaction that marked the outcome, so what Mapping
  records for the event is committed with it.
- `pendingCount(db, map)`: the points of the map still on the phone.
- `wake()`, `reconnected()`, `whenIdle()` and `sweepMedia()`.

**Hides:** its table, which holds only the point's id and its map; the
operations of the Outbox, which hold what is sent (the state of each part is
the state of its operation); copying each media file into the app's folder; and
translating what the API client answers into what the Outbox needs.

- A rejected location ends the point: nothing else of it is sent.
- A rejected media or answer does not stop the rest.
- That the server already has the media of a point (`media_already_attached`)
  means an earlier try landed, so it counts as sent.
- A failure to retry is retried; an answer nobody expected leaves the
  operation stuck.
- Cancelling answers adds a final operation that deletes them on the server.
  The answers that were still waiting are sent first and deleted after; that
  is a few requests more, and it is always right, even for the one being sent
  at that moment.
- A point is delivered when its last operation is sent after `finish`. It is
  deleted in that same transaction, and its file is swept afterwards.
- Files: the copy is made inside the transaction, and the sweep of files that
  nothing refers to goes through Storage's queue, so it cannot delete a copy
  that is just being made. It also runs at the start of the app and after a
  point is removed or delivered. The file the mapper captured (the temporary
  one) is not deleted here; that is Capture's.

**Owns:** the points table and the Outbox's tables, and the media folder
`points-media`. The points table refers to `maps (map_id)` with a cascade.

**There is no step here:** a point only knows the state of each part:
waiting, sent, rejected or stuck. The step lives only in Conversation.

**Tested by:** a fake API client, a fake clock and a fake folder of files, and
Storage on Node's SQLite.

### Outbox (inside Points)

**Does:** sends Points' operations to the server.

**Interface:** used by Points only. `createOutbox({storage, perform, isOnline,
onSettled})`, and then:

- `add(db, lane, operation)`, `close(db, lane)`, `retry(db, lane)` and
  `remove(db, lane)`, all inside the caller's transaction, so an operation is
  recorded with the data it sends. Adding wakes the Outbox by itself when the
  transaction commits.
- `lane(db, lane)`: the state of each operation, and the values of the lane.
  `payloads(db, kind)`: the payloads of every operation of a kind.
- `wake()` for when the app comes back, `reconnected()` for when the
  connection does, and `whenIdle()`.
- `perform(operation, values)` is given by Points and calls the API client. It
  answers: done (with values for the next operations), rejected (with its
  reason, and whether it ends the lane), failure to retry, or stuck.
- `onRejected(db, event)` runs inside the transaction that marked a rejection,
  with the kind of the operation, the reason and whether it ends the lane.
- `onSettled(db, lane, values, completed)` runs inside the transaction that
  marked the last operation, so Points deletes its point and the queue is
  cleaned in the same commit.
- `outboxModule(table, column)` gives the migration. The lane names a row of
  Points' table, and is deleted with it.

**Hides**

- *Lanes:* one lane per point, in order. A stuck point waits in its own lane
  and the others go on. One request at a time, the oldest lane first.
- *Classification:* every answer becomes delivered, rejected with a reason, a
  failure to retry, or stuck. An error nobody expected also leaves the
  operation stuck, which stops only its lane.
- *Values between operations:* an outcome can give values that the next
  operations of the same lane need, such as the point's server id for its media
  and answers.
- *Rejections:* one that ends its lane (the point) leaves the rest blocked and
  never sent; one that does not (the media) lets the rest go on.
- *Retries:* waits of 5 seconds doubling up to one minute, sending only while
  online and while the app is open. A new operation is tried at once.
- *Delivery:* a lane is delivered when it is closed and everything was sent.
  Until closed it stays, so a point does not leave the phone while the mapper
  still answers the survey. A lane with a rejection stays, whole, until it is
  removed.

It is generic: it knows operations and outcomes, not points or surveys.

### Maps

**Does:** keeps the maps the mapper contributes to.

**Interface:** `createMaps({storage, api, now, pendingPoints})`, and then:

- `parseInvitation(text) → the token, or nothing`: a plain function. Only
  `hot-chatmap://join?token=…` is an invitation.
- `join(token, nickname) → the outcome`: joined, already a contributor, the
  invitation is not valid, removed, a nickname is required, the server cannot
  be reached, or something nobody expected.
- `refresh() → the outcome`: asks that run together are one request.
- `list(db)`: the maps in the server's order, and when they were refreshed.
- `configuration(db, map)`: nothing if the map is not there, "not ready" if
  its configuration has not come yet, or the bot (or none).
- `forgetBot(db, map)`: stops asking questions on a map until the next refresh.
- `onEvent(listener)`: `removed` (with its name and how many pending points
  were not sent) and `bot_gone`. As in Points, the listener gets the
  transaction of the change.

**Hides:** the saved copy of the list and of each map's configuration, when the
list was last refreshed, and what happens when a map is gone.

- A map just joined is saved at the end of the list, with its nickname, but
  without its configuration: joining does not bring it. Joining refreshes the
  list at once, and until that works the map is "not ready", so it is not
  opened with the wrong configuration.
- On a map the mapper had already joined, the nickname the phone had stays.
- A refresh that fails keeps the last copy and its date.
- Pending points of a lost map are counted before it is deleted, through the
  `pendingPoints` function that is given to it, because Maps does not know
  Points (Points depends on Maps' table).
- `bot_gone` is raised when a refresh finds the bot off where there was one;
  not when the bot was only forgotten.

**Owns:** the maps table (`maps (map_id, …)`) and the date of the last
refresh. Points' and Mapping's tables reference it and are deleted with it.

**Tested by:** a fake API client and Storage on Node's SQLite.

### History

**Does:** brings the mapper's delivered points of a map from the server, ten
at a time.

**Interface:** `createHistory({api, isOnline, onForbidden})`, and then:

- `first(map)`: opens the chat's history, or asks for its first page again.
  `more(map)`: the next page. `close(map)`: when the chat is left.
- `state(map)`: the points loaded, newest first, with a status (ready, loading
  more, failed or forbidden) and whether there is more to load. It is the same
  object until it changes. `subscribe(listener)` tells when any changes.
- `deliveredOn(map)` and `reconnected()`: for the application's wiring, from
  Points' event and from Connectivity.
- `whenIdle()`.

**Hides**

- Cursors and the pages. The server pages by time and id, so the cursor of the
  last page keeps working when new points come in at the top.
- Asking the first page again keeps the older pages already loaded and the
  cursor after them, so the chat does not jump. Requests made together are one
  request; one made while another is being answered is made after it.
- About a second after something is delivered, it asks again for the first
  page of the map if its chat is open, and several deliveries together make
  one request.
- Without a connection it asks nothing and the state does not change; when
  the connection comes back it asks again for the open chats.
- When the server says the mapper has no access (`not_authorized` or
  `contributor_removed`), it drops the points, shows `forbidden` and calls
  `onForbidden(map)`, which the wiring connects to `Maps.refresh`. The screen
  decides nothing.
- An answer that comes after the chat was closed is ignored.

Nothing is saved: offline there is no history, as today.

**Tested by:** a fake API client and a fake clock.

### Storage

**Does:** the database, with one place for every quirk of `expo-sqlite`.

**Interface:** `transaction(work)`, `read(work)`

**Hides**

- One write at a time.
- Foreign keys on, on every connection.
- The migrations, listed per module, append only.
- On the first start, deleting the old app's database and media folder.

**Tested by:** its interface also runs on Node's SQLite, so every module above
it is tested without a phone.

### API client

**Does:** talks to `chatmap-api`.

**Interface:** `createApiClient(dependencies)`, with one call for each thing the
app asks of the server: `health`, `join`, `maps`, `createPoint`,
`attachMedia`, `answer`, `deleteAnswers` and `history`. Each returns one of:
the data, a rejection with its reason, a failure to retry later, or an
unexpected answer.

**Hides**

- *Classification, in one place:* a success is the data; a 4xx that carries a
  `code` is a rejection with that `code` as its reason; a 5xx, a timeout, a
  408, a 429 or no network is a failure to retry; anything else, including a
  401 (the app always sends its secret) and an error with no `code`, is
  unexpected.
- The wire format: the calls take and give the app's own types (for example,
  the history gives each point with its media kind and its time as a number).
- URLs, the contributor's secret and the authorization header, time limits (20
  seconds, 2 minutes for a file, 5 for the health check), and telling
  Connectivity whether the server answered. `health` does not tell it, because
  Connectivity is the one that asks.
- Whether the file of a media is still on the phone: if not, the call is
  rejected as `file_missing` without asking the server.

**Not here:** deciding what a reason means. That `media_already_attached`
means a retry already landed is Points' knowledge.

**Types from the server's schema:** `npm run generate:api` in `chatmap-app`
writes `chatmap-api/openapi.json`, the schema the API describes, with
`uv run python export_openapi.py` in `chatmap-api`. Then Redocly keeps the
operations listed in `chatmap-app/app-api.redocly.yaml` and the schemas they
reference, and `openapi-typescript` writes their types to
`src/api/schema.d.ts`. `schema.d.ts` is committed; `openapi.json` is not, so it
needs the Python environment of `chatmap-api` (`uv`), and the tests of the app
ask to run `generate:api` when the file is missing. What it checks:

- The types of what the app sends (`NewPoint`, `NewAnswer`) come from the
  requests of the schema, and the bodies the client builds are declared against
  them.
- Each reader says which schema it reads, so a field the server renames or
  removes stops compiling after the types are generated again. The `bot` that
  `maps` gives is assigned to the app's own `Bot` type, which checks the two
  agree.
- A test of the client runs every call with a fake `fetch` and checks the
  route, the method, the query and the form of the media against
  `openapi.json`. The JSON bodies are checked by the types.

The readers stay: they check each answer while the app runs and convert what
the schema cannot say (a time as text becomes a number, the kind of media comes
from its content type). The errors (`code` of each rejection) are not in the
schema yet, so the reasons stay as text.

After the server changes a route the app uses: run `npm run generate:api`, and
fix what the compiler and the test point at.
When the app starts calling a route, add its `operationId` to
`app-api.redocly.yaml` first; until then its types are not generated.

**Identity:** the secret is kept in the phone's secure store under the same
key as the current app (`contributor-secret`), so updating keeps it.

**Tested by:** a fake `fetch`, and a fake clock for the time limits. What
needs the phone (the secure store, `expo/fetch`, the files) is in `phone.ts`
and `secret.ts`, and is only checked by the compiler.

### Connectivity

**Does:** says whether the server can be reached.

**Interface:** `createConnectivity({check})`, and then `online()`,
`subscribe(listener)`, `onReconnect(listener)`, `start()` and `stop()` (the app
is in front or not), `networkChanged()` and `reachability(answered)`, which is
what the API client calls after each request. `check` is the API client's
`health`.

**Hides**

- It starts online, and checks as soon as it is started and every 30 seconds.
- Two failed checks in a row mean offline. After a failed check it asks again
  after 5 seconds, then twice as long each time, up to one minute.
- A request that got an answer clears the failures and postpones the next
  check; a request that got none does not make it offline, it asks for a check.
- Reconnection listeners hear only the change from offline to online.
- One check at a time, and no timers while the app is not in front.

**On the phone:** `phone.ts` starts and stops it with the app's state and the
network changes, and gives the hook the screens use. Only the compiler checks
it.

**Tested by:** a fake `check` and a fake clock.

### Capture

**Does:** gets a location, a photo or video, or an audio from the phone.

**Interface:** `createCapture({camera, microphone, openSettings, deleteFile})`,
and then:

- `location()`: the place, or "cancelled".
- `photoOrVideo()` and `audio()`: the file with what it is (photo, video or
  audio), "cancelled", or "no permission" with whether the phone still lets the
  app ask.
- `microphoneForVideo()`: for the camera, when it switches to video.
- `cameraPermission()`: for a screen that uses the camera by itself, such as
  the invitation scanner. It asks when the phone lets it, and says whether it
  can still be asked, so the screen can send the mapper to the settings.
- `openSettings()` and `release(file)`: the way to the phone's settings, and
  deleting the temporary file once it was used.
- `current()` and `subscribe(listener)`: for the component of the chat that
  shows what was asked. Each request has `finish(result)` and `cancel()`.
- `VIDEO_LIMIT_SECONDS`, 30, for the camera.

**Hides:** permissions, including asking only when the phone lets the app ask,
so the screen can show the notice and the way to the settings when it no longer
can; one capture at a time, whatever is asked while another is open being
cancelled; a result that counts once; and temporary files.

- The location opens even when the location permission is missing: its picker
  says so, and a place can still be chosen on the map. So `location()` has no
  "no permission".
- The camera, the picker and the recorder are components of the screens. They
  are shown when a request is open, and they end it.

**On the phone:** `phone.ts` gives it the permissions of `expo-camera` and
`expo-audio`, the phone's settings, and the deletion of a file. Only the
compiler checks it.

**Tested by:** fake permissions.

### Screens

The map list, the scanner, the join screen, and the map chat.

The invitation scanner asks for the camera through Capture, and when the phone
no longer lets the app ask, it explains how to turn the permission on and opens
the phone's settings. It checks again when the mapper comes back. A code that
is not an invitation is reported with a button to scan again. The join screen
(also the target of the `hot-chatmap://join` link) takes the nickname, and
shows what `Maps.join` answered: the final ones replace the form, and the ones
that can be retried (no connection, something unexpected) keep what was typed.
What each answer says is a plain function that is tested.

The chat shows Mapping's items and one input bar, whose buttons follow what
Mapping says the screen may offer. There is a single bar for both kinds of
map, and one component for each kind of message.

- *States of the map:* Mapping says whether the chat is ready, not ready yet
  (the configuration has not come: the screen asks to try again) or missing
  (the map is gone: a mapper who was inside is taken back to the list).
- *What the screen writes:* the reason shown for a rejection (from the reason
  names, as plain functions that are tested), the notices, the marks, and the
  media: a photo, a video or an audio from the phone's own file or from the
  server, asked with the credential (`mediaSource`), or "Not available
  offline".
- *What it keeps from the current app:* scrolling to the end on the next
  frame, the keyboard on Android, and the User-Agent for the map tiles.
- *The location picker:* the chat shows a host that watches Capture's open
  request and shows the picker for a location (the camera and the recorder
  will be shown the same way). What each option of the picker offers and says,
  and how the page of the map reports back, are plain functions that are
  tested. The picker opens even without the location permission, and the map
  needs a connection but stays once it is shown. Leaving the chat cancels what
  is open.
- *The camera:* the host also shows the camera for a photo or a video. Video
  is cut at the limit of Capture, with the time left counting down, and closing
  the camera while recording discards the video. Switching to video asks for
  the microphone through Capture. When a permission is denied the mapper gets a
  notice that says what it is for and, if the phone no longer asks, a way to
  its settings. The close and stop buttons carry their color in the SVG,
  because `tintColor` does not recolor these icons on Android. After the chat
  has saved what was captured, the temporary file is released.
- *The recorder:* while an audio is being asked for, the recording bar takes
  the place of the input bar: the trash discards, the red stop sends, and the
  time counts up. It sets the audio mode to recording and back (every field on
  each call, because Android replaces the whole mode), and deletes the file it
  discards or leaves behind. What happens to a recording when it ends is a
  plain function that is tested.
- *Time under the messages:* each message of the mapper shows, in the row of
  its marks, when it was sent: the clock for today ("14:32"), the day and the
  clock for another day of this year ("12 Dec 14:32"), and the year too for an
  older one. It is a plain function, tested with local dates, and it does not
  use `Intl`. Each bubble takes the current time once, when it is shown.

### Wiring

**Does:** joins the modules into the application.

**Interface:** `createApp(platform) → the app`, with every module, `start()`
(which returns how to stop it), `wake()` for when the app comes back to the
front, and `whenIdle()`. `appModules()` lists the migrations in the order the
tables need.

**Hides**

- *The platform:* what depends on the phone arrives as an argument (the
  storage, the `fetch`s and the secret, the two folders of media, Capture, the
  clock and the generator of ids). The same wiring then runs in Jest on Node's
  SQLite against a fake server.
- *The cycles:* Connectivity checks through the API client, and the API client
  tells Connectivity; Maps counts pending points through Points; History tells
  Maps when the mapper lost access.
- *Starting:* it deletes old conversations and the files nothing refers to,
  wakes up the sending, and refreshes the maps.
- *Reconnecting:* it refreshes the maps first, so that a map lost while there
  was no connection is gone, with its pending points, before anything is sent;
  then it sends and refreshes the history.

**On the phone:** `phone.ts` builds the real platform, and joins the state of
the app (in front or not) with Connectivity and `wake`. Only the compiler
checks it.

**Tested by:** the whole application through its modules, on a fake server
that answers as the real one does, with its error codes: joining, the whole
path with a bot and without one, no connection, rejections, a survey turned
off, a map lost, the history, and starting.

## Events between modules

A module never calls one above it. When something there matters to a module
above, it raises an event that the module above listens to.

| Event | Raised by | Heard by | What follows |
|---|---|---|---|
| A point was delivered | Points | Mapping | Mapping saves its server id and when it was delivered, for the check and the 30 days, and asks History for its first page again |
| A point was rejected | Points | Mapping | The conversation in progress on that point ends |
| An answer was rejected because the survey is off | Points | Mapping | Mapping ends the surveys in progress on that map and calls `Maps.forgetBot` |
| The list changed | Maps | Mapping, screens | A map whose bot is gone drops a conversation that has no point yet |
| Maps were removed | Maps | Screens | The notice, and going back to the list |
| Reconnected | Connectivity | Outbox, Maps, History | Send, refresh the list, refresh the history |

## How the hard cases of the behavior fit

- **A map without a bot:** Conversation with the empty configuration. There is
  no second flow.
- **The bot turned on while a point waits for its media:** the conversation
  keeps the configuration it started with, so that point finishes without a
  bot.
- **A location sent before the start:** Conversation does not use it. Its
  transcript entry is marked unused, so Timeline shows "not saved".
- **The same point on the phone and the server:** on the phone a point always
  goes by its local id. When the server creates it, Points keeps the server's
  id next to it, and Mapping keeps it after delivery. Timeline uses it to
  recognise the point in the history. It is stored in one place and never
  copied into the transcript.
- **A double tap on an option:** the choice names its question, so
  Conversation ignores it once that question is answered.
- **Cancelling while an answer is being sent:** the cancellation is an
  operation in the same lane, after the answers, so the deletion reaches the
  server last.
- **Losing access to a map:** Maps deletes the map, and the foreign keys,
  working on every connection, delete its points, operations, transcript and
  state.
- **Dismiss and Discard:** Mapping removes the point from Points, and its
  entries from the transcript.

## Server side

What `chatmap-api` needs, beyond the table in
[app_behavior.md](app_behavior.md#server-changes-this-needs):

- **The WhatsApp flow as a pure step function and an adapter.** Today its
  handlers call the stores directly. As a step function (state and event in;
  new state, messages and orders out) with an adapter that does the I/O, it
  mirrors Conversation.
- **Shared conversation scenarios.** The bot's rules exist twice, in Python and
  TypeScript, because the app must answer offline. To keep them from drifting,
  the scenarios they share are written once, as JSON files in
  `conversation-scenarios/` at the root of the repository, outside both apps,
  and both test suites run them. Where the two differ, WhatsApp is the
  reference, and each difference is decided case by case. Inputs that only the
  app has, such as tapping an option or "continue without media", and its "not
  saved" marks, get scenarios of their own in the same folder. The format is
  described in the README of the folder.
- **One rule for a complete bot.** The rule that validates saving a
  configuration also decides whether the app receives it.
- **An OpenAPI the app's client can be generated from.** For later: the
  client's types are written by hand for now.

## Testing

- **Runner:** Jest with `jest-expo`, the preset Expo recommends, run with
  `npm test`. The tests live in `chatmap-app/__tests__/`, and a test imports
  modules through the `@/` alias of `src`.
- **Pure modules:** tables of scenarios, plus the shared conversation
  scenarios.
- **Modules with data:** Storage on Node's SQLite, with fake API client, clock
  and Connectivity. Node's SQLite runs inside Jest, with foreign keys on.
- **Screens:** a few tests of what they show for a given input, and no domain
  logic to test there. They use React Native Testing Library, added when the
  screens are written.
- **Happy paths on a device:** Maestro, added after the screens exist. Its
  flows live in a folder of their own, apart from the Jest tests, and the
  screens carry stable test ids for them to find.
- **The phone:** the manual cases of [app_behavior.md](app_behavior.md), at
  the end.
- Before calling a change done: `npm run typecheck`, `npm run lint` and
  `npm test`.

## Order of work

1. Server changes: rejections with a reason, history pages of 10, deleting a
   point's answers, and the bot's configuration for the app. They are small.
2. The shared conversation scenarios.
3. Conversation and Timeline, test first.
4. Storage, then Outbox against a fake API client.
5. Points, Maps, History, Mapping.
6. Capture, the wiring and the screens. The platform workarounds found in the
   current app's comments carry over here: the keyboard on Android, scrolling on the
   next frame, colors fixed in the SVG icons, players keyed by their source,
   and the User-Agent for map tiles.
7. The WhatsApp flow as a step function, running the same scenarios.

The current app was removed; the new one is written in its place, in
`chatmap-app`.
