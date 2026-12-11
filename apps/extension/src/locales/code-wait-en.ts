// What the badge and the popup say about a code sent to the person (ADR 0092, delivery 7).
export const codeWaitEn = {
  "Pateat: waiting for the code sent by email, until {{time}}. Click to stop waiting.":
    "Pateat: waiting for the code sent by email, until {{time}}. Click to stop waiting.",
  "Pateat: waiting for the code sent by SMS, until {{time}}. Click to stop waiting.":
    "Pateat: waiting for the code sent by SMS, until {{time}}. Click to stop waiting.",
  "Pateat: waiting for the code sent by email or SMS, until {{time}}. Click to stop waiting.":
    "Pateat: waiting for the code sent by email or SMS, until {{time}}. Click to stop waiting.",
  popupCodeWaitEmail_one: "Waiting for the code sent by email — {{count}} minute left",
  popupCodeWaitEmail_other: "Waiting for the code sent by email — {{count}} minutes left",
  popupCodeWaitSms_one: "Waiting for the code sent by SMS — {{count}} minute left",
  popupCodeWaitSms_other: "Waiting for the code sent by SMS — {{count}} minutes left",
  popupCodeWaitAny_one: "Waiting for the code sent by email or SMS — {{count}} minute left",
  popupCodeWaitAny_other: "Waiting for the code sent by email or SMS — {{count}} minutes left",
  "Stop waiting": "Stop waiting",
  "Pateat no longer waits for a code on this page.":
    "Pateat no longer waits for a code on this page.",
  "Pateat could not stop waiting. Try again.": "Pateat could not stop waiting. Try again.",
  "A code arrived by email but Pateat did not type it: {{why}}.":
    "A code arrived by email but Pateat did not type it: {{why}}.",
  "A code arrived by SMS but Pateat did not type it: {{why}}.":
    "A code arrived by SMS but Pateat did not type it: {{why}}.",
  "A code arrived by email or SMS but Pateat did not type it: {{why}}.":
    "A code arrived by email or SMS but Pateat did not type it: {{why}}.",
  "it was sent to another address than this account's":
    "it was sent to another address than this account's",
  "it could not be read as a code for this login": "it could not be read as a code for this login",
  "more than one code arrived for this login": "more than one code arrived for this login",
  "it matched more than one login waiting for a code":
    "it matched more than one login waiting for a code",
  "you typed in the code field": "you typed in the code field",
  "the page no longer asked for a code sent to you":
    "the page no longer asked for a code sent to you",
  "the page changed before Pateat could type it": "the page changed before Pateat could type it",
  "you stopped waiting for it": "you stopped waiting for it",
  "the login ended before Pateat could type it, as when its tab was closed":
    "the login ended before Pateat could type it, as when its tab was closed",
} as const;
