import test from "node:test";
import assert from "node:assert/strict";
import { buildInvitationLink, isValidInvitationToken, parseInvitationToken } from "./invitationLink.js";

const token = "0123456789abcdef".repeat(4);

test("new invitation links keep the one-time bearer token in the URL fragment", () => {
  const link = buildInvitationLink("https://campusforge-preview.onrender.com/", token);
  const url = new URL(link);
  assert.equal(url.origin, "https://campusforge-preview.onrender.com");
  assert.equal(url.pathname, "/");
  assert.equal(url.search, "");
  assert.equal(url.hash, "#invite=" + token);
  assert.equal(url.toString().includes("?invite="), false);
});

test("invitation parsing prefers fragments and remains compatible with older query links", () => {
  assert.equal(parseInvitationToken("", "#invite=" + token), token);
  assert.equal(parseInvitationToken("?invite=" + token, ""), token);
  assert.equal(parseInvitationToken("?invite=bad", "#invite=" + token), token);
});

test("invalid or credential-like values are rejected as invitation tokens", () => {
  assert.equal(isValidInvitationToken(token), true);
  assert.equal(isValidInvitationToken("short"), false);
  assert.equal(parseInvitationToken("", "#invite=password"), null);
  assert.throws(() => buildInvitationLink("https://example.com", "not-a-token"), TypeError);
});
