const INVITATION_TOKEN_PATTERN = /^[0-9a-f]{64}$/i;

export function isValidInvitationToken(token) {
  return typeof token === "string" && INVITATION_TOKEN_PATTERN.test(token);
}

export function buildInvitationLink(origin, token) {
  if (!isValidInvitationToken(token)) {
    throw new TypeError("The invitation token is invalid.");
  }
  const url = new URL(origin);
  url.searchParams.delete("invite");
  url.hash = "invite=" + token;
  return url.toString();
}

export function parseInvitationToken(search = "", hash = "") {
  const fragment = new URLSearchParams(String(hash).replace(/^#/, ""));
  const query = new URLSearchParams(String(search));
  const token = fragment.get("invite") || query.get("invite");
  return isValidInvitationToken(token) ? token : null;
}
