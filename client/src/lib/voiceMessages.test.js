import test from "node:test";
import assert from "node:assert/strict";
import { formatVoiceMessageBody, parseVoiceMessageBody } from "./voiceMessages.js";

const fileId = "f5f4936e-2e55-4ce0-8f32-dfc9cb98b18d";

test("formats and parses a valid voice message reference", () => {
  const body = formatVoiceMessageBody(fileId, 34);
  assert.equal(body, "CFVOICE:1:" + fileId + ":34");
  assert.deepEqual(parseVoiceMessageBody(body), { fileId, durationSeconds: 34 });
});

test("rejects malformed IDs and durations outside the recording limit", () => {
  assert.throws(() => formatVoiceMessageBody("not-a-uuid", 3), TypeError);
  assert.throws(() => formatVoiceMessageBody(fileId, 0), RangeError);
  assert.throws(() => formatVoiceMessageBody(fileId, 91), RangeError);
});

test("ordinary and malformed chat text is never interpreted as a voice attachment", () => {
  assert.equal(parseVoiceMessageBody("hello"), null);
  assert.equal(parseVoiceMessageBody("CFVOICE:1:" + fileId + ":999"), null);
  assert.equal(parseVoiceMessageBody("CFVOICE:1:" + fileId + ":30 extra"), null);
});
