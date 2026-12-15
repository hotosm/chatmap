# App behavior — contract for the rewrite of `chatmap-app`

## Purpose

`chatmap-app` is being written again from scratch. This document is the
contract the new app must meet: what the current app does, plus the changes
decided for the rewrite. Every change from the current app is marked
**Change**. Anything not written here is not a requirement.

The rest of the documents in this folder describe the current app; this one
does not depend on them.

## Vocabulary

| Term | Meaning |
|---|---|
| **Mapper** | The person contributing to a map from the app |
| **Point** | A location, with at most one media file (photo, video or audio) and the answers to the map's survey |
| **Bot** | The conversation the map's owner configures: the start, location, media and end messages, the error message of each step, the max attempts message with its two options, and the survey questions |
| **Conversation** | The chat of one map on this phone: what the mapper sent and what the bot answered |
| **Sending** | Moving what was recorded on the phone to the server |
| **Delivered** | The server has every part of the point |
| **Rejected** | The server received a request and answered that it will not take it; trying again does not change that |
| **Marks** | What each sent bubble shows: a clock (on the phone), a check (on the server) or an alert (rejected or stuck) |

## 1. Joining a map

**How the mapper gets there**

- From "Scan invitation" on the map list, which opens the QR scanner.
- From a `hot-chatmap://join?token=…` link, for example opened by the phone's
  camera.
- Offline, "Scan invitation" looks dimmed; tapping it explains that joining
  needs a connection.

**Scanner**

- Asks for the camera permission, with a button to give it.
- **Change:** when the phone no longer lets the app ask again, the scanner
  explains how to turn the permission on in the phone's settings.
- A QR that is not a ChatMap invitation is reported, with a button to scan
  again.

**Nickname**

- Required. Spaces around it are removed. "Join" is enabled once it has text.
- If the connection fails, the app says so and keeps what was typed.

**Result**

| Server answer | What the mapper sees |
|---|---|
| Joined | "You joined …" |
| Already a contributor | That they already contribute; the map keeps the nickname it had |
| Invitation no longer valid, or a link without a token | "This invitation is no longer valid. Ask the map owner for a new QR." |
| Removed from the map | "You were removed from this map." |

- **Change:** a map just joined can only be opened once the app has its
  configuration (whether it has a bot or not). Today, opened before the list
  is refreshed, a map with a bot behaves as one without.

**Identity**

- There is no account. Each installation has its own secret, kept outside the
  database.
- Uninstalling the app loses it: the mapper has to scan an invitation again,
  and the points made before do not show.
- **Change:** the rewritten app reads the same secret as the current one, so
  updating does not require scanning again. This needs the new app to be
  published as the same app.

## 2. Map list

- Shows only the maps where the mapper is a contributor, each with its name
  and "Contributing as" with the nickname.
- Refreshes when the list is shown, when pulled down, and when the connection
  comes back. Shows when it was last updated.
- Offline, or if the refresh fails, it shows the last saved copy and says so.
- With no maps, it invites the mapper to scan an invitation.

**Losing access to a map**

- The map disappears from the list, and a notice says so, with how many
  pending points were not sent.
- A mapper inside that map is taken back to the list.
- **Change:** the pending points of that map are deleted from the phone. Today
  they stay and keep being sent.

## 3. Chat on a map with a bot

**When it applies**

- A map has a bot when the server sends its complete configuration. Otherwise
  the chat without a bot applies (section 4).
- The mapper can type, and send a location, photo, video or audio, at any
  time.
- While there is text typed, the camera and microphone buttons are replaced by
  "Send".
- Each message of the mapper shows, under it, the time it was sent: the clock
  for today ("14:32"), the day and the clock for another day of this year
  ("12 Dec 14:32"), and the year too for an older one. A point that comes from
  the server shows the time of the point on all its messages. The bot's
  messages show no time.
- **Change:** text with nothing but spaces counts as empty, in every step:
  "Send" does not show.

**Normal path**

1. Any text: the bot sends the start message and asks for the location.
2. The location creates the point; the bot asks for the media.
3. The mapper sends a photo, video or audio, or taps "Continue without media".
4. The survey questions follow, one at a time.
5. The bot sends the end message, and the conversation starts over.

**Questions**

- A single choice question is answered by tapping an option or by typing its
  number. Typing the text of the option does not count.
- Only the question waiting for its answer can be tapped. Earlier ones stay
  disabled, with the chosen option marked.
- A free text question takes any text.
- **Change:** tapping an option answers that question and no other one. Today
  the tap sends only the number, so a quick double tap could also answer the
  next question.

**Mistakes**

- Anything that does not fit the step gets the step's error message, and the
  bot asks again.
- A location or media file sent before the start does not count: the bot sends
  the start message, asks for the location, and counts it as a mistake.
- **Change:** every location, photo, video or audio that the bot did not use
  shows a "not saved" mark. Texts get no mark.
- The bot takes as many mistakes in a row as the owner set. The next one shows
  the max attempts message with two options, "cancel" and "restart", answered
  by tapping or by number. The count starts over whenever the mapper moves to
  the next step.
- **Cancel:** the answers of the point are deleted, on the phone and on the
  server. The point and its media stay. The bot sends nothing.
- **Restart:** the earlier point stays as it was; the bot sends the start
  message and asks for the location.

**Continuity**

- Each map has its own conversation, and it carries on from the same step after
  the app is closed and opened again.
- Everything works offline.
- The chat opens at its end, and stays there when a message arrives or the
  keyboard opens.
- **Change:** the conversation of a point is deleted from the phone 30 days
  after the point is delivered. Messages that belong to no point, such as a
  start or a location that was not used, are deleted 30 days after they were
  sent. From then on, the point is shown from the server's data (section 8).

**When the owner changes the bot**

- A conversation in progress keeps the configuration it started with.
  "Restart" uses the new one.
- Turned off before the point exists: the conversation is dropped when the map
  list refreshes.
- Turned off after the point exists: the conversation goes on until the server
  rejects an answer because the survey is off. Then the survey ends, with a
  notice (section 7).
- If the server rejects the point, the conversation ends and the reason is
  shown.

## 4. Chat on a map without a bot

**When it applies**

- The map has no bot configuration. The survey only exists as part of a
  complete bot: a map with survey questions but without the bot's messages has
  no survey in the app.

**Path**

1. At first only the location can be sent. The camera and microphone are
   disabled, and the text field is a label: "Share location, then a photo,
   video or audio."
2. The location creates the point. The camera and microphone are enabled, the
   location is disabled, and "Continue without media" shows.
3. The mapper sends a photo, video or audio, or continues without media. The
   chat starts over.

- One point in progress per map.
- No bot messages, no text, no mistakes.

**Continuity**

- Carries on from the same step after the app is closed and opened again.
- Works offline, with the same marks.
- If the server rejects the point, the reason is shown and the chat starts
  over. If that happens while a photo is being taken or audio recorded, the
  app says the media could not be attached.
- **Change:** the conversation is deleted 30 days after the point is
  delivered, as with a bot.

**When the owner turns the bot on**

- **Change:** a point waiting for its media finishes the way it was, without a
  bot, and the bot starts with the next point. Today that point is left waiting
  forever.

## 5. Capturing a location and media

These apply to both chats.

**Location**

- The current location, or a place chosen by moving the map under a pin.
- Offline, only the current location: the map needs a connection.
- If the location permission is missing, the picker says so.

**Camera**

- The back camera, for a photo or a video.
- Closing the camera while recording discards the video.
- **Change:** a video lasts at most 30 seconds. While recording, the camera
  shows how much time is left, and stops by itself at the limit.

**Audio**

- The trash button discards the recording; the stop button sends it.

**Permissions and looks**

- **Change:** if the camera or microphone permission is denied, the app shows
  a notice. Today the button does nothing visible.
- **Change:** the camera's close button shows white, and the recording's stop
  button red. Today both show black.

## 6. Sending

Everything is recorded on the phone first. Sending it to the server is a
separate step that the app does by itself whenever it can.

**What is sent**

A point travels to the server in separate requests:

1. The location. Receiving it, the server creates the point.
2. The photo, video or audio, added to that point.
3. Each answer, one at a time.
4. If the mapper cancelled the survey, a request to delete the answers that had
   already arrived.

**When**

- When something is recorded, when the app opens, when the mapper comes back to
  it, and when the connection comes back.
- Only while the app is open: nothing is sent in the background.

**Order**

- Within a point: the location, then the media, then the answers, in the order
  they were given.
- Between points: the oldest first.
- **Change:** a stuck point does not hold back the others (section 7). Today,
  an answer from the server that the app does not expect is retried forever,
  and nothing after it is sent.

**Connection**

- The app checks the server every 30 seconds, and whenever the network changes
  or the mapper comes back to the app.
- Two failed checks in a row mean offline. Offline, nothing is sent.

**Retries**

- After a network or server failure, the app waits 5 seconds, then twice as
  long each time, up to one minute. When the connection comes back, it tries
  at once.
- A request is cut after 20 seconds; one carrying a file, after 2 minutes.
- Trying again never creates anything twice.

**After delivery**

- A delivered point leaves the phone's queue, and its file is deleted from the
  phone. The chat shows the server's copy.
- **Change:** offline, the photo, video or audio of a delivered point shows
  "Not available offline".

**Cancelling**

- **Change:** no cancelled answer is left on the server, even one that was
  being sent at the moment of cancelling.

## 7. Rejections

A failure means "not now, try later": no signal, or the server is down. A
rejection means the server received the request and said no. The app stops
trying and tells the mapper.

**The point**

- Reasons: the mapper can no longer contribute to the map, the map no longer
  exists, or the server did not accept the point.
- Nothing else of that point is sent: neither its media nor its answers.
- If it was the point in progress, the conversation with the bot ends.

**The media**

- Reasons: the file type is not supported, the file is no longer on the phone,
  or the server did not accept it.
- The point stays, and its answers are still sent.

**An answer**

- In general, the answer shows that it could not be saved. The other answers
  are still sent.
- The survey was turned off: "The survey for this map was turned off. You can
  keep mapping." The app stops asking questions on that map and ends the
  surveys in progress there.

**After a rejection**

- What was rejected stays in the chat with its alert and the reason, until the
  mapper taps "Dismiss". Then it is deleted from the phone, with its file.

**Changes**

- **Change:** the server sends the reason by name, such as "survey turned
  off", instead of the app working it out from the HTTP status.
- **Change:** an answer from the server that is neither a failure nor a known
  rejection leaves that point stuck. It shows an alert, "Could not send", with
  two buttons: "Retry" and "Discard".

## 8. History

Once a point is delivered, the phone no longer keeps it. To show it in the
chat, the app asks the server for it again: that is the history.

**What it brings**

- Only the mapper's own points on that map, made from the app with this
  installation. Not other contributors' points, not points sent through
  WhatsApp, not points the owner removed.
- **Change:** 10 points at a time, newest first. Today it is 50. At the top of
  the chat, "Tap to load more" brings the next 10.

**How each point looks**

- The location on a map; the photo, video or audio, played when tapped; and
  each question with its answer.
- A single choice question lists all its options, with the chosen one marked.

**When it refreshes**

- When the mapper opens the map.
- About a second after something is sent, so the point just delivered shows.

**Offline or failing**

- Offline the history cannot be asked for. If there is nothing else to show:
  "History is not available offline."
- If asking fails: "Could not load your history. Tap to retry."
- If the server says the mapper no longer has access: a notice, and the map
  list refreshes, which removes the map and takes the mapper back to the list.

**Changes**

- **Change:** a delivered point shows with its conversation for 30 days after
  delivery, and after that built from the server's data. Points built from the
  server show before the conversation, because they are the oldest.
- A point shows once. When it comes back in the history, it is recognised as
  the same point, and it changes to the server's data without flickering.

## Server changes this needs

| Change | Why |
|---|---|
| Each rejection carries its reason by name; a 4xx is final, a 5xx or a network failure is retried | The app tells rejections apart without knowing each endpoint (section 7) |
| The bot's configuration is sent once per map, or nothing without a bot; whether it is complete is decided by the same rule that validates saving it | The app needs the bot's messages, not only its survey questions, to talk without a connection (section 3) |
| The history comes in pages of 10 | Section 8 |
| A point's survey answers can be deleted, for cancelling; deleting answers that are not there is not an error | Cancelling the survey deletes the answers that already arrived (sections 3 and 6) |

## Existing installations

- **Change:** the rewritten app starts with a new database. On its first start
  it deletes the old database and its folder of media files. Anything pending
  in the old app is lost; the secret, kept apart, is not (section 1).
