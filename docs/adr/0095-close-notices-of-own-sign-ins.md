# ADR 0095: Close a site's notice of a sign-in Pateat made

Status: accepted by the owner on 2026-12-28 at 05:55 UTC. The owner asked at
05:28 UTC why a site's sign-in notices still arrive after Pateat logged in, and
agreed to this rule: a notice of the same site right after a login by Pateat is
closed, and a sign-in Pateat has no record of is told as before. Details marked
"chosen by an agent" were not asked. Implemented and tested with synthetic mail
only; it closes nothing until fumi's owner adopts the second manifest. Extends
[ADR 0092](0092-codes-and-links-sent-to-the-person.md) (fumi's owner offers) and
[ADR 0055](0055-login-records-sent-to-the-service.md) (what a device tells the
service).

Date: 2026-12-28

## Context

Many sites mail "New sign-in to your account" after each login. When Pateat made
the login, the mail tells nothing new, and it hides the notices that matter.
fumi, the owner's mail archive, already lets a Worker claim a mail
([`FumiOffer`](../../services/api/README.md#fumioffer)): `handled` closes it
without a notification, and `not_applicable` leaves it to fumi's own rules.

The service cannot use what it has now. A login's record arrives when the login
ends, and in 17 real notices from 2026-12-10 to 2026-12-28 the mail usually came
first: by 0 to 13 seconds in most, and by 58 to 257 seconds where the login
ended late, at a further challenge or on a page Pateat could not judge. Waiting
for the record would delay the notices of strangers' sign-ins, which are the
ones to tell quickly. The report of a recipe's use
([ADR 0058](0058-automatic-recipe-removal.md)) is sent at most once an hour.

## Decision

### The device reports a sign-in as it makes it

`POST /v1/sign-ins` takes `{ version: 1, login, origin }`, such as
`https://workspace.example.com` with the login's random ID, and nothing about
the account (chosen by an agent). The extension sends it in the background:

- just before a step that may send the site a credential, as decided for
  [ADR 0007](0007-existing-passkey-assertions.md) (`credentialSent`), and before
  it opens a sign-in link;
- when the person submits what a login only filled;
- when Pateat answers a passkey request, also outside a login;
- when the tab comes back from an identity provider;
- when a login reached signed in, on any route.

A frame's login names its own origin and the page's, and a login that ended on
another origin names that one too. A passkey answered in a tab that has a login,
also an ended one, counts as that login's: it is a second factor or a check of
who is there more often than a new sign-in, whose notice then only notifies. The
profile setting `serviceReports` turns this off with the login records; notices
then arrive as before. A failed send is not retried.

### The service keeps it for an hour

The owner's `CodeWaits` object keeps the device, the login's ID, the site
(registrable domain), the host, the first and last time and the operation that
used it, deleted an hour after the last report. All reports of one login on one
site are one sign-in, also when it moves to another host of the site or takes
long.

### One sign-in explains one notice

`FumiLoginNotice` is a second entrypoint of the Worker for fumi's plugin
`pateat-login-notice`, with the caller check, protocol and owner of `FumiOffer`
(no caller check since
[ADR 0092's amendment of 2027-01-02](0092-codes-and-links-sent-to-the-person.md#amendment-2027-01-02-fumis-simpler-offers-and-no-caller-token)).
A mail is `handled` only when all of these hold (chosen by an agent, after
Kogane's
[ADR 0140](https://github.com/risu729/kogane/blob/main/docs/adr/0140-login-notice-correlation.md),
which closes the notices of its own logins):

1. The subject says that a sign-in took place, in general English or Japanese
   words (`src/login-notices/subject.ts`), and holds no word of a code, a link,
   a password, a request, a refusal, a doubt of the site's about the sign-in, or
   an account change. An "unrecognized" device is how sites call a new one, so
   it is no doubt. No rule names a site
   ([ADR 0033](0033-no-site-specific-features.md)).
2. Cloudflare authenticated the From domain, and its registrable domain is the
   sign-in's.
3. The sign-in's first or last report came from five minutes before fumi
   received the mail to 30 seconds after it.
4. Where the text names hosts of the site that the owner is known to log in to,
   from the login records or the kept sign-ins, the sign-in's host is one of
   them. A sign-in to one workspace then does not explain the notice of another
   workspace in those records.
5. No other notice used the sign-in.

Every other mail is `not_applicable`, and fumi tells the person as before. The
result is stored, so a repeated offer gets the same answer.

## Consequences

- After the Worker is deployed, fumi needs a second entry for it in its RPC
  owners (Worker `pateat-api`, entrypoint `FumiLoginNotice`, a `ref` of its own)
  and its owner adopts the manifest.
- fumi tells the person of a matching mail whose text it cannot offer, as one
  over 16 KiB, whatever its rules say. The manifest's match therefore asks for a
  word of a notice beside the word of signing in.
- A site that sends two notices of one login still notifies once.
- A notice from a domain other than the login's site, one in another language
  and one whose subject says nothing of a sign-in still notify. So does one that
  names only another host the owner logs in to than the one Pateat used.
- If someone else signs in to a site within the window of a login by Pateat
  whose own notice never came or came later, their notice is closed in its
  place. The short window limits this, and so does rule 4, but not for a
  workspace that no login record names, as one used only with passkeys on its
  page. The mail stays in fumi's archive.
- A passkey answered while no login runs in the tab, and the login or other
  passkey that then finishes the same sign-in, on that page, the next one or the
  tab that opened it, may count as two. One of them could close a stranger's
  notice within the window.
- A wrong password also counts as a sign-in for the window, since the device
  cannot know its result when the notice arrives.
- Logins that other programs make are not known to Pateat's service.

## Alternatives

- Match the login records alone. It misses the logins that end late and makes
  every unexplained notice wait.
- Hold a mail until a record comes or a bound passes. The report at the submit
  needs no wait.
- Ask a model whether the mail is a notice of this login. The text says neither
  which program signed in nor when exactly, so the model could only repeat the
  checks above, at a cost for each mail.
- A rule in fumi that drops all sign-in notices. It would hide a stranger's.
