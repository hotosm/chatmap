import { expect, test as it } from 'vitest'

import {
  APP, NO_QUESTIONS, WHATSAPP, channelLocked, channelsFromSetup, maxAttemptsHasProblems, problemsIn, withChannel,
} from '../src/utils/botSetup';

const message = (bot_step, prompt = "a message", error_message = null) =>
  ({ id: bot_step, bot_step, position: null, prompt, error_message, options: [] });
const steps = () => [
  message("start"),
  message("location", "Share the location", "That is not a location"),
  message("media", "Send the content", "That is not a photo"),
  message("end"),
];
const singleChoice = (changes = {}) => ({
  id: "q-1", bot_step: "single_choice", position: 0, prompt: "Condition?", error_message: "Pick a number",
  options: ["Good", "Bad"], ...changes,
});
const freeText = (changes = {}) => ({
  id: "q-2", bot_step: "free_text", position: 1, prompt: "Any comment?", error_message: "Send a text", options: [],
  ...changes,
});
const attempts = (changes = {}) => ({
  id: null, max_attempts_quantity: 3, notify_message: "Too many tries", to_restart: "Restart", to_cancel: "Cancel",
  ...changes,
});

// problemsIn
it('asks the incorrect answer of each question only when the bot works on WhatsApp', () => {
  const messages = [...steps(), singleChoice({ error_message: "" }), freeText({ error_message: null })];

  expect([...problemsIn(messages, false, [WHATSAPP, APP])]).toEqual(["q-1", "q-2"]);
  expect([...problemsIn(messages, false, [WHATSAPP])]).toEqual(["q-1", "q-2"]);
  expect([...problemsIn(messages, false, [APP])]).toEqual([]);
});
it('still asks the text and the options of a question without WhatsApp', () => {
  const messages = [singleChoice({ prompt: " " }), freeText({ error_message: null })];

  expect([...problemsIn(messages, false, [APP])]).toEqual(["q-1"]);
  expect([...problemsIn([singleChoice({ options: ["Good"] })], false, [APP])]).toEqual(["q-1"]);
});
it('asks every step to turn the bot on with WhatsApp', () => {
  const messages = [message("keyword"), message("start", ""), message("location", "Share the location"), message("media"), message("end")];

  expect([...problemsIn(messages, true, [WHATSAPP, APP])]).toEqual(["start", "location", "media"]);
});
it('asks no step to turn the bot on only in the app, but at least one question', () => {
  const blank = [message("start", ""), message("location", ""), message("media", ""), message("end", "")];

  expect([...problemsIn(blank, true, [APP])]).toEqual([NO_QUESTIONS]);
  expect([...problemsIn([...blank, freeText({ error_message: null })], true, [APP])]).toEqual([]);
});
it('lets a setup with the bot off have no steps nor questions', () => {
  expect([...problemsIn([], false, [APP])]).toEqual([]);
  expect([...problemsIn([], false, [WHATSAPP])]).toEqual([]);
});

// maxAttemptsHasProblems
it('asks the cancel or restart messages only to turn the bot on with WhatsApp', () => {
  const missing = attempts({ to_cancel: "" });

  expect(maxAttemptsHasProblems(missing, true, [WHATSAPP])).toBe(true);
  expect(maxAttemptsHasProblems(missing, true, [WHATSAPP, APP])).toBe(true);
  expect(maxAttemptsHasProblems(missing, true, [APP])).toBe(false);
  expect(maxAttemptsHasProblems(missing, false, [WHATSAPP])).toBe(false);
  expect(maxAttemptsHasProblems(attempts(), true, [WHATSAPP])).toBe(false);
});

// channelsFromSetup
it('takes the channels the API gives, and only WhatsApp before it answers', () => {
  expect(channelsFromSetup({ channels: [APP] })).toEqual([APP]);
  expect(channelsFromSetup(null)).toEqual([WHATSAPP]);
});

// withChannel
it('turns a channel on or off keeping the order of the channels', () => {
  expect(withChannel([APP], WHATSAPP, true)).toEqual([WHATSAPP, APP]);
  expect(withChannel([WHATSAPP, APP], WHATSAPP, false)).toEqual([APP]);
  expect(withChannel([WHATSAPP], WHATSAPP, true)).toEqual([WHATSAPP]);
});

// channelLocked
it('locks both channels of a map that is not linked', () => {
  expect(channelLocked([APP], APP, false)).toBe(true);
  expect(channelLocked([APP], WHATSAPP, false)).toBe(true);
});
it('locks only the last channel left on a linked map', () => {
  expect(channelLocked([WHATSAPP], WHATSAPP, true)).toBe(true);
  expect(channelLocked([WHATSAPP], APP, true)).toBe(false);
  expect(channelLocked([WHATSAPP, APP], WHATSAPP, true)).toBe(false);
  expect(channelLocked([WHATSAPP, APP], APP, true)).toBe(false);
});
