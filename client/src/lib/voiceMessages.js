const VOICE_MESSAGE_PATTERN = /^CFVOICE:1:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):(\d{1,2})$/i;

export function formatVoiceMessageBody(fileId, durationSeconds) {
  if (typeof fileId !== "string" || !/^[0-9a-f-]{36}$/i.test(fileId)) {
    throw new TypeError("A valid voice attachment ID is required.");
  }
  const duration = Math.round(Number(durationSeconds));
  if (!Number.isInteger(duration) || duration < 1 || duration > 90) {
    throw new RangeError("Voice messages must be between 1 and 90 seconds.");
  }
  return "CFVOICE:1:" + fileId + ":" + duration;
}

export function parseVoiceMessageBody(body) {
  if (typeof body !== "string") return null;
  const match = VOICE_MESSAGE_PATTERN.exec(body);
  if (!match) return null;
  const durationSeconds = Number(match[2]);
  if (durationSeconds < 1 || durationSeconds > 90) return null;
  return { fileId: match[1], durationSeconds };
}
