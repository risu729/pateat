# ADR 0086: Logins in frames are treated like logins in the tab's page

Status: accepted by the owner on 2026-11-07 at 13:06 UTC, who chose "option A:
treat them the same way" on a decision card asking whether a login inside a
frame should be treated like one in the tab's top page. The proposal was
reviewed against the code by a subagent first. The delivery order, the item-URL
condition on the tab's new page and the visibility condition below were in the
proposal; details marked "chosen by an agent" were not asked. Amends
[ADR 0016](0016-recipe-generation-trigger.md) (frames are sent, delivery 3),
[ADR 0017](0017-login-forms-in-frames.md) (a whole-tab navigation after a
frame's login), [ADR 0022](0022-login-attempts-per-tab-and-origin.md) (moves),
[ADR 0027](0027-per-account-login-routes.md) (which logins are watched),
[ADR 0029](0029-local-sign-in-state.md) (frames are read), and for delivery 3
[ADR 0018](0018-recipe-generation-route.md),
[ADR 0035](0035-page-kinds-per-site.md) (frames are no longer counted as pages
not sent), [ADR 0041](0041-repair-stale-recipes.md),
[ADR 0048](0048-password-method-button.md),
[ADR 0061](0061-personal-details-during-a-login.md) and
[ADR 0081](0081-authenticator-method-button.md) (each also in a frame). Amended
on 2026-12-25 by an agent's fix that
[reads the URL a frame has now](#amendment-2026-12-25-a-frame-that-changes-its-url-in-place).

Deliveries 1 (the reading after a step and the tab's new page), 2 (the popup)
and 3 (generation) are implemented.

Date: 2026-11-07

## Context

Apple Account's sign-in, `https://account.apple.com/sign-in`, has no sign-in
form in the tab's page. The form is in
`<iframe id="aid-auth-widget-iFrame" src="https://idmsa.apple.com/appleauth/auth/authorize/signin?...">`:
an identifier input `#account_name_text_field` (`type=text`,
`autocomplete=off`), a password input `#password_text_field` inside an
`aria-hidden` region, and a Continue button `#sign-in`. After Continue, the
password input shows in the same frame document on the same path (checked in
cloud Chromium on 2026-11-07 at 12:58 UTC with a synthetic address, without
Pateat). After the sign-in the frame hands its result to its page
(`response_mode=web_message`), and the page, a single-page application, changes
its URL in place to `/account/manage` (a client-side redirect from
`/account/manage` to `/` was observed without a navigation request).

The owner reported in [#1378](https://github.com/risu729/pateat/issues/1378)
that the login stayed at the identifier step. No recipe of
`https://idmsa.apple.com` existed on the service (checked in production D1 on
2026-11-07 at about 13:05 UTC), because frames are never sent for generation
(ADR 0016). Even with a recipe, a login in a frame was neither read after its
steps (ADR 0029) nor watched (ADR 0027), and the page that replaced the frame's
page ended it `cancelled` (ADR 0017), so it could never be recorded as signed in
nor save its account choice.

## Decision

A login inside a frame is treated as one in the tab's page wherever both of
these hold; otherwise nothing changes for that frame:

1. The login's item matches both the frame's URL and the tab's URL (ADR 0017's
   rule for every fill, now also for generation).
2. For sending a page for generation: the frame's element is shown in the tab's
   page (delivery 3), so a hidden or prefetched sign-in frame is never sent.

| Tab URL | Frame URL | Item URI (base domain) | Result |
| --- | --- | --- | --- |
| `https://account.apple.com/sign-in` | `https://idmsa.apple.com/appleauth/auth/authorize/signin` | `apple.com` | sent for generation, logged in, read |
| `https://evil.example/` | `https://idmsa.apple.com/appleauth/auth/authorize/signin` | `apple.com` | nothing (the tab does not match) |
| `https://news.example/` | `https://ads.example/frame` | none | nothing, as before |

### Delivery 1: reading after a step and the tab's new page

- A login in a frame reads its sign-in state after an effect step (ADR 0029) in
  the frame's document, as a top-level login reads its page: a code input, a
  CAPTCHA or a password input continuing, the form shown again with a failure
  rejecting. The first new document of the same frame after a password
  submission is read as `reshown`, as the first new top document is for a
  top-level login.

- A `password` login in a frame whose result stops at `challenge` or settles as
  unknown is watched (ADR 0027) for the same 10 minutes, and so is one whose
  wait for the site runs out (ADR 0022, amended 2026-11-03): it holds its origin
  against other tabs for the watch, as a top-level login does. Showing the
  route's first step again in a new document of the same frame abandons the
  watch, as in the tab's page.

- When the page around the frame is replaced, by a new top document or by a URL
  change of the same document whose frame no longer shows a document, the page
  there is read for the login's result, as a top-level login's page of another
  origin of the site is right after a password submission (ADR 0022), when:
  - the login's last effect step, other than a passkey's, or a code it entered
    ran at most 30 seconds before (`SITE_MOVE_MS`), or the login is watched and
    its watch still lasts, as while the person enters a code the site sent to a
    device; and
  - the login's item matches the new page's URL (chosen by an agent in place of
    "the same site as the frame", since a bank page may embed a sign-in frame
    from a vendor's own site).

  Whether the frame still shows a document is asked by its frame ID alone, which
  every document answers from its start (`login.frame.present`, answered by the
  `document_start` content script), so a frame that moved to its next document
  is still there once that document starts; a frame that does not answer within
  a second counts as still there, as for a new page (ADR 0017). The frame is
  asked the same way when the tab's top page announces while the worker knows no
  document of the frame, as after a worker restart during the watch (chosen by
  an agent after review). The move is kept until a hello of the tab's top page
  ends the login, so the page announcing again during the check, or going away
  before it was read, still leaves the login to the tab's page.

  The page then completes the login when it is quiet and shows the account's
  username, or else when the judge answers `signed-in` once (`judgeMove`), and
  the account choice is saved under the frame's origin. Pateat fills and clicks
  nothing there. Otherwise the login ends without resubmitting, `cancelled` as
  before (ADR 0017), and a watched one ends where it stopped. Each miss is
  logged as `login.move`, with `no-vault-match` for a page the item does not
  match.

- After the sign-in form showed again with nothing else in a frame, the tab asks
  for an account again (ADR 0021 D) in that frame, whose document is asked to
  announce again, as the tab's page is for a top-level login. Until delivery 2
  the login stayed watched instead (chosen by an agent).

### Delivery 2: the popup

- While a login in a frame of the tab waits for an account, the popup offers the
  choice for the frame's origin, so a person with two Apple items can pick one.
  The choice says the sign-in form is embedded in this page from the frame's
  host, lists the frame origin's default first, and "Make it the default for"
  names the frame's host, since the pick's default is saved for the frame's
  origin (ADR 0017). The page's own default list stays beside it, named "Default
  account for" the page's host (chosen by an agent). A frame of the page's own
  origin waits as the page does. The choice ends, badge and all, once the tab
  shows another page than the one the frame was announced in, or a new page
  replaced the frame's. The choice answer carries `frame`, and so does
  `login.popup`.
- A frame refused because only its own URL matches the item
  (`frame-top-mismatch`) is explained in the popup: the sign-in form embedded in
  this page (`idmsa.apple.com`) is not logged in to because this page
  (`evil.example`) does not match the item. The page's status carries the
  frame's origin as `mismatchedFrame`, only for a frame announced in the page
  the tab still shows, and the page section shows the line under the login's.

### Delivery 3: generation

- A frame's page is sent for generation under ADR 0016's conditions, with the
  two conditions above. Only the frame's document is described, under its own
  origin and path (`https://idmsa.apple.com`,
  `/appleauth/auth/authorize/signin`), without its query, and the recipe made
  there is the frame origin's, as ADR 0017's recipes are. The tab's page is
  still sent only when it shows a sign-in input itself.
- A recipe's continuation after an `advance` (ADR 0018), its handlers' buttons
  (ADR 0048, ADR 0081), automatic repair (ADR 0041) and the judge run in a frame
  as in the tab's page.

How delivery 3 is implemented (chosen by an agent):

- Whether the frame shows is read inside the frame, as Chrome has no
  `runtime.getFrameId` to find the frame's element from the tab's page: the
  frame's viewport is more than a pixel each way and part of it is in the tab's
  viewport, as an `IntersectionObserver` with the implicit root reports it, with
  some area unless the frame's root element has none (an ancestor's overflow
  clip leaves an intersection without area); where the page around the frame is
  of the frame's own origin, its frame element must also be rendered, not
  `visibility: hidden`, more than a pixel each way and in its page's viewport,
  which is read before the observer's first reading. A `display: none`, empty,
  one-pixel or off-screen frame does not show; one below the fold shows once
  scrolled to. Checked in cloud Chromium on 2026-11-07 with frames of another
  origin. Until it shows, the frame offers nothing; once it shows, it offers its
  page as a page whose form shows then would: within the step wait, or later
  once per path (ADR 0016, amended 2026-11-04). The worker asks for the
  description to send with `shown`, which a frame that does not show then
  answers `frame-hidden`, logged as the page's skip.
- The items the page is sent for are those that match the frame's URL and the
  URL the tab shows then (or whose origins the item was granted for the tab's
  origin); with none, the skip is logged `no-vault-match` `frame-top-mismatch`.
- A frame's page is never sent as a sign-in entry (ADR 0031), whose press leads
  the tab's page, nor as a passkey-only page (ADR 0053), since Pateat answers
  passkey requests only in the tab's page. A frame on a `confirm` recipe's path
  is not watched as one (ADR 0035); it is not sent again either. Entry repair
  stays the tab page's.
- Once a recipe is stored, every frame of its origin and path that holds no
  login announces again, as the tab's pages do.
- A frame that does not show reports no sign-in input left without a ready first
  step, so a hidden frame is never repaired as a stale page. A recipe the item
  cannot run (ADR 0058 A) is repaired from a frame too, except for the passkey
  route.
- The usernames hidden from a frame's page are those of every item that matches
  the frame's URL, also one that does not match the tab's URL and that the page
  is not sent for.
- The frame count of ADR 0035 (`frame`) is gone: such frames are now sent.
- The described-page watch (ADR 0027 amendment of 2026-11-04) and route reads in
  place stay the tab page's, as after delivery 1.

## Consequences

- A sign-in form in a frame of an item's site works like one in its page, at the
  same cost of one generation per page (Clef first, then Claude, ADR 0083).
- A frame's page goes to the service only when the item matches both the frame
  and its page, so an embedding page of another site gets nothing, and an
  advertisement frame costs one message on load, as before.
- Base-domain matching lets any page of the item's registrable domain embed the
  frame, as it already lets it fill one (ADR 0017).
- A frame hidden until the person opens it, as a sign-in dialog, is sent once it
  shows: within the step wait as any page, and after it for a sign-in input
  shown then, as a form shown in place later is (ADR 0016, amended 2026-11-04;
  checked in Chromium by an extension test). An identifier alone, a list or a
  passkey button shown only after the wait is not sent, as in the tab's page.
- Whether a frame shows says nothing about a page that covers it or makes it
  transparent, nor, inside a page of another origin, about `visibility: hidden`
  on its element: such a frame counts as shown. A change of `visibility` around
  a frame of the page's own origin is read at the frame's next look, as after a
  change of its page.
- A watched login in a frame reads only new documents of its frame and the tab's
  new page: a change in place inside the frame's document, as Apple's code page,
  is not read again, so its result comes from the page that replaces the frame's
  page. The route's first step shown in place in a later document of the frame
  still ends the watch, and a document that switched accounts in place
  ([ADR 0078](0078-the-pages-own-account-switch.md)) starts again, as in the
  tab's page; until 2026-12-24 both were refused as repeats.
- A worker restart forgets the step's time, so after a restart within 30 seconds
  of the step the tab's new page is refused as busy until the login's site wait
  settles it; it is then watched, and the page's next announcement is read for
  its result.
- Whether a frame is gone is told only by Chrome answering that no document of
  it listens; a document that went away before it answered leaves the frame
  there.

## Alternatives

- Keep frames out of generation and only explain in the popup that the form is
  in a frame. No new send and no new cost, but Apple Account and banks with a
  sign-in frame would never log in. The owner chose the option above.
- Require the tab's new page to be on the same site as the frame. Apple's page
  and frame are both on `apple.com`, but a page embedding a vendor's frame would
  never complete.

## Amendment 2026-12-25: a frame that changes its URL in place

An agent's fix for [#2337](https://github.com/risu729/pateat/issues/2337), not
asked of the owner; it applies the decision above to a frame it missed.

Agoda's `https://www.agoda.com/account/signin.html` shows its sign-in form in a
frame of its own origin. In the owner's Chrome that frame loaded at
`/en-au/ul/login` and its script then changed the URL to
`/en-au/ul/login/signin` in the same document. Chrome gives an extension the URL
a frame's document loaded with, and unlike the tab's page a frame has no tab
whose URL follows the change. So the worker held the page at `/en-au/ul/login`
while the frame announced its form at `/en-au/ul/login/signin`, and the
announcement was dropped without a log line. No page was sent for generation,
and a recipe's first step on that path would not have started either.

A frame's announcement now carries the frame's current URL (`url` in
`login.document.ready`, from the content script). The worker uses it as the
frame's URL when its origin is the one Chrome named and its path is another than
Chrome's, and otherwise keeps Chrome's URL (`senderNow`). A changed query or
fragment alone changes nothing: a frame does not announce each one, so a
**Log in now** or **Fill** request made for the older URL would end with
`page-changed` once the frame announced again. The item must match that URL, as
it must match the current URL of the tab's page, and the tab's URL as before.
The URL stays inside the extension: the service still receives only the origin
and the path (delivery 3).

**Known limit.** The URL is read when the frame announces. A frame that changes
its URL while one of its logins runs is handled as before, and a request made
between a path change and the next announcement ends with `page-changed`;
pressing again works, as in the tab's page.

Alternative: read the frame's URL with the `webNavigation` permission, whose
events follow such changes. It is a new permission for what the content script
already knows.
