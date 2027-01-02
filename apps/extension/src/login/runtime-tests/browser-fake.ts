import { createBrowserEvent } from "./browser-event";
export function createBrowserFake() {
  const state = {
    storage: {} as Record<string, unknown>,
    messages: [] as {
      type: string;
      values?: { slot: string; value: string }[];
      account?: { username: string };
      accountSwitch?: unknown;
      outcome?: string;
      /** `login.state`: the sign-in elements of a form shown again in a new document. */
      fields?: unknown[];
      /**
       * `login.observe`: the targets read, such as signed-in markers, and the state each
       * must reach.
       */
      targets?: unknown[];
      require?: string[];
    }[],
    /** Overrides the document's answer to an execution, such as a wrong-account refusal. */
    /** What a page answers when it is told what to choose (ADR 0092, 2026-12-31). */
    choose: { ok: true },
    /** The same, for a page that asks the worker before it presses its button. */
    onChoose: undefined as undefined | ((message: Record<string, unknown>) => Promise<unknown>),
    executeReply: undefined as
      | undefined
      | {
          ok: boolean;
          reason?: string;
          detail?: string;
          switchable?: true;
          mutation?: "none" | "possible";
        },
    /**
     * Whether the document answers an advance with its next step's measurement; without
     * it, as a document that took none, the advance cannot be confirmed on its path.
     */
    measures: true,
    /** The document's answer to clicking an account switch. */
    switchReply: { ok: true } as { ok: boolean },
    /** What the document says a chooser login would click on its list (ADR 0028). */
    chosen: { ok: true, click: "entry" } as { ok: boolean; click?: string; miss?: object },
    /**
     * Which username the value the page set in its account input equals (ADR 0028
     * amendment of 2026-10-23).
     */
    siteAccount: { ok: false } as { ok: boolean; index?: number; spent?: true },
    /** Runs while the document compares it, before `siteAccount` is answered. */
    onSiteAccount: undefined as undefined | (() => Promise<void>),
    /**
     * What the page shows for a continuation, when an observation asks (ADR 0018): `true`
     * for a loaded page with a password input other than the asked targets, `false` for
     * one still loading, or the answer's parts.
     */
    signIn: false as
      | boolean
      | { password?: boolean; identifier?: boolean; blank?: boolean; newPassword?: true },
    /** What a page that may only say its session timed out answers (ADR 0031). */
    timedOut: undefined as undefined | { look: unknown; press?: unknown },
    granted: true,
    pageUrl: "https://login.example/signin",
    /** Whether every tab's page finished loading. */
    tabStatus: "complete" as "loading" | "complete",
    onExecute: undefined as
      | undefined
      | ((message: Record<string, unknown>, tabId: number) => Promise<void>),
    /** Per-tab URLs; other tabs use `pageUrl`. */
    tabUrls: {} as Record<number, string>,
    /** By tab, the tab that opened it, as `tabs.get` names it. */
    openers: {} as Record<number, number>,
    /** Tabs in an incognito window. */
    incognito: new Set<number>(),
    /** Tabs another tab of their window hides: `tabs.get` says they are not active. */
    inactive: new Set<number>(),
    /** Tabs whose window is not the focused one, as one restored behind another. */
    unfocused: new Set<number>(),
    /** Each `tabs.update`, as a sign-in link opened in its tab (ADR 0092, delivery 8). */
    tabUpdates: [] as { tabId: number; url?: string }[],
    /** Completion, then rejection target states reported by observation. */
    observed: ["unique", "missing"],
    observedPath: "/signin",
    /** When set, each requested target is reported unique only if its value is listed. */
    present: undefined as Set<string> | undefined,
    /** The document's answer while it waits for a step's elements. */
    awaited: { ok: true } as { ok: boolean; reason?: string; miss?: string },
    /** Runs while the document waits for a step's elements. */
    onAwait: undefined as undefined | (() => void),
    /** Overrides `awaited` for one wait when it answers, as a chooser's list does. */
    awaitReply: undefined as
      | undefined
      | ((readiness: {
          accounts?: boolean;
        }) =>
          | { ok: boolean; reason?: string; miss?: string }
          | undefined
          | Promise<{ ok: boolean; reason?: string; miss?: string } | undefined>),
    /** Documents that went away with their page; messages to them fail. */
    gone: new Set<string>(),
    /** Frames that show no document anymore; `login.frame.present` to them fails. */
    goneFrames: new Set<number>(),
    /** What a page that asks for the birth date does with its fill (ADR 0035, 2026-12-31). */
    onBirthDate: undefined as undefined | ((message: Record<string, unknown>) => Promise<unknown>),
    /** What a page that may only confirm the person answers (ADR 0035, 2026-12-31). */
    onIdentity: undefined as undefined | ((message: Record<string, unknown>) => Promise<unknown>),
    /** Replaces the answer to `login.frame.present`, as a frame that is slow to answer. */
    onPresent: undefined as undefined | ((frameId: number | undefined) => Promise<unknown>),
    /** Every runtime's tab-closed listener, so a test can close its tabs afterwards. */
    removed: [] as ((tabId: number) => void)[],
    /** Every runtime's tab-replaced listener, as Chrome calls it for a discarded tab. */
    replaced: [] as ((added: number, removed: number) => void)[],
    /** Every runtime's tab-updated listener, as Chrome calls it when a tab's page changes. */
    updated: [] as ((tabId: number, change: { url?: string; status?: string }) => void)[],
    /** Every runtime's browser-start listener. */
    startup: [] as (() => void)[],
    /** The open windows, by whether each is incognito. */
    windows: [false] as boolean[],
    /** Every runtime's window-closed listener. */
    windowRemoved: [] as ((windowId: number) => void)[],
    /** The document's description of itself, by the page asked for. */
    extracted: {} as Record<string, unknown>,
    /**
     * The page signs the document reports for ADR 0029, or a function of the `login.state`
     * message that gives them; none when unset.
     */
    signs: undefined as
      | undefined
      | Record<string, boolean | string>
      | ((message: Record<string, unknown>) => Record<string, boolean | string>),
    /** The document's title, which a wait for a sent code goes with; unanswered when unset. */
    title: undefined as string | undefined,
    /** The age of the document that goes with its title, when the person pressed nothing. */
    titleAge: undefined as number | undefined,
    /** The hosts the document's terms and privacy links lead to; unanswered when unset. */
    termsHosts: undefined as { hosts: string[]; doubted: string[] } | undefined,
    /** What the document says of its scripts' requests since a press; no error when unset. */
    responses: undefined as undefined | { quietMs?: number; changed?: true; replaced?: true },
    /** Whether the document says it has finished loading, with its signs. */
    loaded: true,
    /** The person's own presses in the page, which end its wait for a CAPTCHA as a change does. */
    pagePresses: 0,
    /** Something else of the page's reading that changes, each time it is called; none unset. */
    pageChanges: undefined as undefined | (() => unknown),
    /** The HTTP status of an error page the document says it is, with its signs. */
    errorStatus: undefined as number | undefined,
    /** The status that the page's own request came back with after the press (ADR 0029). */
    refusedStatus: undefined as number | undefined,
    /** `chrome.storage.session`. */
    session: {} as Record<string, unknown>,
    /** Present elements that are hidden or disabled, for an observation that asks. */
    unusable: new Set<string>(),
    /**
     * Present elements that still show but are disabled or busy: unusable for every
     * requirement but `present`, `shown`, `shown-input` and `passkey-button`, as a
     * "Verifying" button is.
     */
    disabled: new Set<string>(),
    /**
     * Present inputs that are hidden, as under a `display: none` ancestor: unusable for
     * every requirement but `present` and `input`, which count hidden inputs. `unusable`
     * stands for elements that are no such input as well.
     */
    hiddenInputs: new Set<string>(),
    /**
     * Whether `hiddenInputs` sit in a closed dialog while another modal dialog that holds
     * none of them is open: those are then unusable for `input-unless-modal` too (ADR 0029
     * amendment of 2026-12-09). `login.state` then says the same of the sign-in form's.
     */
    modal: false,
    /**
     * Whether `hiddenInputs` sit in a closed dialog with no other modal dialog open: those
     * are then unusable for `input-unless-closed-dialog`, the judge gate's requirement on a
     * page with no sign, but not for `input-unless-modal` (ADR 0029 amendment of
     * 2026-12-10). `modal` implies a closed dialog too.
     */
    closedDialog: false,
    /**
     * Whether the page asks for a one-time code or where to send it: a signed-in marker (a
     * target with `links`) that shows is then unusable to a running login (`signingIn`, ADR
     * 0029 amendment of 2026-12-24).
     */
    asksForCode: false,
    /**
     * Present elements that a step's wait counts as usable but the page's description does
     * not see: hidden from assistive technology, transparent, tiny or off-screen, as a
     * password input an email form keeps for the browser.
     */
    faint: new Set<string>(),
    /**
     * Code fields whose page says the code was sent, as an emailed code's page does:
     * unusable for `totp-code`, and the only ones usable for `sent-code` (ADR 0027
     * amendment of 2026-11-17, ADR 0092).
     */
    codeSent: new Set<string>(),
    /** Code inputs whose page says it will send the code, which reads as said to be sent. */
    codeToSend: new Set<string>(),
    /** Inputs that name themselves a one-time code's, so no sign-in field (`shown-input`). */
    codeNamed: new Set<string>(),
    /** Code inputs that hold a value, which `unusable` keeps from a code. */
    typedCode: new Set<string>(),
    /**
     * Buttons of a page that asks where to send a code and offers one address or number: the
     * only ones usable for `code-destination` (ADR 0092 amendment of 2026-12-24).
     */
    destinations: new Set<string>(),
    /**
     * What a `login.destination.option` with a username answers of the option it has chosen;
     * `uncompared` for a page that compares its address but shows none yet.
     */
    destinationOption: { ok: true, recipient: "unknown" } as Record<string, unknown>,
    /**
     * Empty code fields whose page names an authenticator app: the only ones usable for
     * `watched-totp-code` (ADR 0027 amendment of 2026-11-17).
     */
    appCode: new Set<string>(),
    /** Code fields whose page says that a code was refused: none usable for `next-app-code`. */
    refusedCode: new Set<string>(),
    /**
     * Step buttons of a page whose heading names the passkey sign-in: the only ones usable for
     * `passkey-heading-button` (ADR 0049 amendment of 2026-12-26).
     */
    passkeyHeaded: new Set<string>(),
    /** The document's answer to `login.code.watch`: its code field's digest now. */
    codeDigest: "0000000000000000" as string | undefined,
    /** Inputs edited since Pateat's fill: unusable for `filled` (ADR 0041). */
    edited: new Set<string>(),
    /** Elements that match more than once. */
    ambiguous: new Set<string>(),
    /** The document's answer to the popup's fill of a personal detail (ADR 0061). */
    detailFillReply: undefined as unknown,
    /** An observation that asks for one of these answers nothing readable. */
    unobservable: new Set<string>(),
    /** Tab-specific toolbar badge text and title. */
    badges: {} as Record<number, { text?: string; title?: string }>,
    /** Each `login.reconnect` and the document it was sent to. */
    reconnects: [] as { tabId: number; frameId?: number; documentId?: string }[],
    /** The document's announce in answer to `login.reconnect`, as the content script does. */
    onReconnect: undefined as undefined | (() => Promise<unknown>),
    /** The document's answers about a site's sign-in entry (ADR 0031). */
    entry: {
      hosts: { ok: true, hosts: [] as string[] } as unknown,
      inspect: undefined as unknown,
      press: { ok: true } as unknown,
      check: { ok: true, signIn: true, start: false, signUp: false } as unknown,
      /** The pressed document's answer about itself: nothing it opened without a new URL. */
      pressed: { ok: false } as unknown,
    },
    /** Runs when the document presses its sign-in entry. */
    onPress: undefined as undefined | (() => void),
    /** The document's answer to an account switch's logout click (ADR 0063). */
    logoutClick: { ok: true } as unknown,
    /** Runs when the document presses a logout click, as the page then changes. */
    onLogoutClick: undefined as undefined | ((message: Record<string, unknown>) => void),
    /** The document's control that says it logs out by its words (ADR 0063). */
    logoutLocal: { ok: false, reason: "none" } as unknown,
    /** The open tabs `tabs.query` lists, by ID; none when unset. */
    openTabs: undefined as number[] | undefined,
    /** The document's answer about the card it shows beside a card detail (ADR 0061). */
    cardHints: undefined as unknown,
    /**
     * The secret question the page shows beside an answer input (ADR 0061), compared with
     * the names a `login.detail.question` sends as the content script does: the entry with
     * an alternative contained in it, after the same normalization. None when unset. Of
     * several lines, each is a text block, and the last stands beside the input.
     */
    question: undefined as string | undefined,
    /**
     * The document's answers to a native login's stay-signed-in press (ADR 0065 amendment
     * of 2026-11-22), by command; `{ ok: true }`, which prepares nothing, when unset.
     */
    stay: undefined as undefined | ((message: Record<string, unknown>) => unknown),
    /**
     * The document's answer once a code's input went away in place (ADR 0022 amendment of
     * 2026-12-25); unreadable when unset, as from a page that went away itself.
     */
    codeGone: undefined as undefined | (() => unknown),
  };
  const browser = {
    runtime: {
      id: "synthetic-extension",
      getURL: (path: string) => `chrome-extension://synthetic-extension${path}`,
      onStartup: {
        addListener: (listener: () => void) => {
          state.startup.push(listener);
        },
      },
    },
    permissions: { contains: async () => state.granted },
    action: {
      setBadgeText: async ({ tabId, text }: { tabId: number; text: string }) => {
        state.badges[tabId] = { ...state.badges[tabId], text };
      },
      setTitle: async ({ tabId, title }: { tabId: number; title: string }) => {
        state.badges[tabId] = { ...state.badges[tabId], title };
      },
      setBadgeBackgroundColor: async () => undefined,
      setBadgeTextColor: async () => undefined,
    },
    storage: {
      session: {
        get: async (keys: string | string[]) =>
          Object.fromEntries(
            [keys]
              .flat()
              .filter((key) => key in state.session)
              .map((key) => [key, state.session[key]]),
          ),
        set: async (values: Record<string, unknown>) => {
          Object.assign(state.session, structuredClone(values));
        },
      },
      local: {
        setAccessLevel: async () => undefined,
        get: async (keys: string | string[]) =>
          Object.fromEntries(
            [keys]
              .flat()
              .filter((key) => key in state.storage)
              .map((key) => [key, state.storage[key]]),
          ),
        set: async (values: Record<string, unknown>) => {
          Object.assign(state.storage, structuredClone(values));
        },
        remove: async (keys: string | string[]) => {
          for (const key of [keys].flat()) delete state.storage[key];
        },
      },
    },
    tabs: {
      onUpdated: (() => {
        const event =
          createBrowserEvent<
            [number, { url?: string; status?: string }, { id?: number; url?: string }]
          >();
        // A test may also call the listeners it finds in `state.updated` itself.
        return {
          ...event,
          addListener: (
            listener: (tabId: number, change: { url?: string; status?: string }) => void,
          ) => {
            state.updated.push(listener);
            event.addListener(listener);
          },
        };
      })(),
      onCreated: createBrowserEvent<[{ id?: number; openerTabId?: number; url?: string }]>(),
      query: async () =>
        (state.openTabs ?? []).map((id) => ({
          id,
          url: state.tabUrls[id] ?? state.pageUrl,
          incognito: state.incognito.has(id),
        })),
      get: async (id: number) => ({
        id,
        // Each tab has a window of its own, so a tab's window is focused unless `unfocused`.
        windowId: 100 + id,
        url: state.tabUrls[id] ?? state.pageUrl,
        incognito: state.incognito.has(id),
        active: !state.inactive.has(id),
        status: state.tabStatus,
        ...(state.openers[id] === undefined ? {} : { openerTabId: state.openers[id] }),
      }),
      update: async (id: number, change: { url?: string }) => {
        state.tabUpdates.push({ tabId: id, ...change });
        if (change.url !== undefined) state.tabUrls[id] = change.url;
        return { id, url: state.tabUrls[id] ?? state.pageUrl };
      },
      sendMessage: async (
        _tabId: number,
        message: Record<string, unknown>,
        options?: { frameId?: number; documentId?: string },
      ) => {
        if (options?.documentId && state.gone.has(options.documentId))
          throw new Error("Could not establish connection. Receiving end does not exist.");
        state.messages.push(structuredClone(message) as (typeof state.messages)[number]);
        if (message["type"] === "login.frame.present") {
          if (state.onPresent) return state.onPresent(options?.frameId);
          if (options?.frameId !== undefined && state.goneFrames.has(options.frameId))
            throw new Error("Could not establish connection. Receiving end does not exist.");
          return true;
        }
        if (message["type"] === "login.reconnect") {
          state.reconnects.push({ tabId: _tabId, ...options });
          return (await state.onReconnect?.()) ?? { ok: false };
        }
        if (message["type"] === "login.await") {
          state.onAwait?.();
          return (
            state.awaitReply?.(message["readiness"] as { accounts?: boolean }) ?? state.awaited
          );
        }
        /** A target's state with `present`, as the content script reports it. */
        const stateOf = (value: string, require: string | undefined) =>
          !state.present!.has(value)
            ? "missing"
            : state.ambiguous.has(value)
              ? "ambiguous"
              : ([undefined, "present"].includes(require) === false && state.unusable.has(value)) ||
                  ([
                    undefined,
                    "present",
                    "shown",
                    "shown-input",
                    "shown-control",
                    "passkey-button",
                  ].includes(require) === false &&
                    state.disabled.has(value)) ||
                  ([undefined, "present", "input"].includes(require) === false &&
                    (require !== "input-unless-modal" || state.modal) &&
                    (require !== "input-unless-closed-dialog" ||
                      state.modal ||
                      state.closedDialog) &&
                    state.hiddenInputs.has(value)) ||
                  (require?.startsWith("described-") === true && state.faint.has(value)) ||
                  (require === "shown-input" && state.codeNamed.has(value)) ||
                  (require === "filled" && state.edited.has(value)) ||
                  (require === "totp-code" && state.codeSent.has(value)) ||
                  (require === "sent-code" &&
                    !state.codeSent.has(value) &&
                    !state.codeToSend.has(value)) ||
                  (require === "chosen-code" && state.appCode.has(value)) ||
                  (require === "stated-code" && !state.codeSent.has(value)) ||
                  (require === "passkey-heading-button" && !state.passkeyHeaded.has(value)) ||
                  ((require === "code-destination" || require === "own-code-destination") &&
                    !state.destinations.has(value)) ||
                  (require === "watched-totp-code" && !state.appCode.has(value)) ||
                  (require === "next-code" &&
                    (state.codeSent.has(value) ||
                      state.refusedCode.has(value) ||
                      state.typedCode.has(value))) ||
                  (require === "next-app-code" &&
                    (!state.appCode.has(value) || state.refusedCode.has(value)))
                ? "unusable"
                : "unique";
        /** Why a target has its state, as the content script explains it for the log. */
        const checkOf = (value: string, require: string | undefined) => {
          const found = stateOf(value, require);
          if (found === "unique") return "ok";
          if (found === "missing") return "missing";
          if (found === "ambiguous") return "matches-2";
          if (require?.startsWith("described-") === true && state.faint.has(value))
            return "transparent";
          if (require?.endsWith("writable") === true) return "not-writable";
          // A disabled button shows but cannot be pressed.
          if ((require === "clickable" || require === "idle-button") && state.disabled.has(value))
            return "not-clickable";
          if (require === "totp-code")
            return state.unusable.has(value) || state.disabled.has(value)
              ? "not-writable"
              : "code-sent";
          if (require === "code-destination" || require?.startsWith("email-code-choice"))
            return "code-destinations";
          if (require === "own-code-destination") return "code-task";
          if (require === "chosen-code" && state.typedCode.has(value)) return "code-typed";
          if (require === "sent-code" || require === "chosen-code" || require === "stated-code")
            return state.unusable.has(value) || state.disabled.has(value)
              ? "not-writable"
              : "code-not-sent";
          if (require === "next-code")
            return state.unusable.has(value) || state.disabled.has(value)
              ? "not-writable"
              : state.hiddenInputs.has(value)
                ? "not-rendered"
                : state.typedCode.has(value)
                  ? "code-typed"
                  : state.refusedCode.has(value)
                    ? "code-refused"
                    : "code-sent";
          // The page's words are read for the app before they are for a refusal.
          if (require === "next-app-code" && !state.appCode.has(value)) return "code-unnamed";
          if (require === "next-app-code" && state.refusedCode.has(value)) return "code-refused";
          if (require === "watched-totp-code")
            return state.unusable.has(value) || state.disabled.has(value)
              ? "not-writable"
              : state.codeSent.has(value)
                ? "code-sent"
                : "code-unnamed";
          return "unusable";
        };
        if (
          message["type"] === "login.observe" &&
          (message["targets"] as { value: string }[]).some((entry) =>
            state.unobservable.has(entry.value),
          )
        )
          return { ok: false };
        if (message["type"] === "login.observe")
          return {
            ...(message["explain"] && state.present
              ? {
                  checks: (message["targets"] as { value: string }[]).map((entry, index) =>
                    checkOf(entry.value, (message["require"] as string[] | undefined)?.[index]),
                  ),
                }
              : {}),
            path: state.observedPath,
            targets: state.present
              ? (message["targets"] as { value: string }[]).map((entry, index) => {
                  const found = stateOf(
                    entry.value,
                    (message["require"] as string[] | undefined)?.[index],
                  );
                  return state.asksForCode &&
                    message["signingIn"] === true &&
                    (message["links"] as boolean[] | undefined)?.[index] === true &&
                    found !== "missing"
                    ? "unusable"
                    : found;
                })
              : [...state.observed],
            ...(message["signIn"]
              ? {
                  signIn:
                    typeof state.signIn === "boolean"
                      ? {
                          loaded: state.signIn,
                          password: state.signIn,
                          identifier: false,
                          signInIdentifier: false,
                          blank: false,
                        }
                      : {
                          loaded: true,
                          password: state.signIn.password === true,
                          identifier: state.signIn.identifier === true,
                          signInIdentifier: state.signIn.identifier === true,
                          blank: state.signIn.blank === true,
                          ...(state.signIn.newPassword ? { newPassword: true } : {}),
                        },
                }
              : {}),
          };
        if (message["type"] === "login.destination.option") {
          // As the page answers before it is given the username to compare.
          const { recipient } = state.destinationOption;
          if (recipient === undefined || recipient === "unknown") return state.destinationOption;
          if (message["username"] === undefined)
            return { ...state.destinationOption, recipient: "uncompared" };
          return recipient === "uncompared"
            ? { ...state.destinationOption, recipient: "unknown" }
            : state.destinationOption;
        }
        if (message["type"] === "login.detail.card" && state.cardHints) return state.cardHints;
        if (message["type"] === "login.detail.question") {
          const shown = state.question;
          if (shown === undefined) return { ok: true };
          // As the document compares them: a name within the text, a confirmed question as
          // the whole question after its label.
          const normalized = (text: string) => {
            const folded = text.normalize("NFKC").trim();
            let end = folded.length;
            while (end > 0 && (folded[end - 1] === "?" || folded[end - 1] === ":")) end -= 1;
            return folded.slice(0, end);
          };
          const blocks = shown.split("\n").map(normalized);
          const wholes = blocks.map((block) => [
            block,
            normalized(block.slice(block.indexOf(":") + 1)),
          ]);
          const names = message["names"] as (
            | { name: string }
            | { question: string }
            | { whole: string }
          )[];
          const asks = (ask: (typeof names)[number]) =>
            "name" in ask
              ? blocks.some((block) => block.includes(normalized(ask.name)))
              : "whole" in ask
                ? wholes.at(-1)!.includes(normalized(ask.whole))
                : wholes.flat().includes(normalized(ask.question));
          const lengthOf = (ask: (typeof names)[number]) =>
            asks(ask) ? Object.values(ask)[0]!.length : -1;
          const longest = Math.max(...names.map(lengthOf));
          const index = longest < 0 ? -1 : names.findIndex((ask) => lengthOf(ask) === longest);
          // Two unconfirmed names of one question answer none.
          const tie = names.filter((ask) => "whole" in ask && asks(ask)).length > 1;
          return index < 0 || tie ? { ok: true } : { ok: true, index };
        }
        if (message["type"] === "login.code.watch")
          return state.codeDigest === undefined
            ? { ok: false }
            : { ok: true, digest: state.codeDigest };
        if (state.stay && String(message["type"]).startsWith("login.stay."))
          return state.stay(message);
        if (message["type"] === "login.code.gone" && state.codeGone) return state.codeGone();
        if (message["type"] === "login.birth-date.fill") return state.onBirthDate?.(message);
        if (String(message["type"]).startsWith("login.identity."))
          return state.onIdentity?.(message);
        if (message["type"] === "login.switch") return state.switchReply;
        if (message["type"] === "login.detail.fill")
          return (
            state.detailFillReply ?? { ok: true, ...(message["press"] ? { pressed: true } : {}) }
          );
        if (message["type"] === "login.choose") return state.chosen;
        if (message["type"] === "login.site.account") {
          await state.onSiteAccount?.();
          return state.siteAccount;
        }
        if (message["type"] === "login.timed-out.look") return state.timedOut?.look;
        if (message["type"] === "login.timed-out.press") return state.timedOut?.press;
        if (message["type"] === "login.entry.hosts") return state.entry.hosts;
        if (message["type"] === "login.entry.inspect") return state.entry.inspect;
        if (message["type"] === "login.entry.check")
          return message["pressed"] ? state.entry.pressed : state.entry.check;
        if (message["type"] === "login.logout.click") {
          state.onLogoutClick?.(message);
          return state.logoutClick;
        }
        if (message["type"] === "login.logout.local") return state.logoutLocal;
        if (message["type"] === "login.entry.press") {
          state.onPress?.();
          return state.entry.press;
        }
        if (message["type"] === "login.title" && state.title !== undefined)
          return {
            ok: true,
            title: state.title,
            ...(state.titleAge === undefined ? {} : { age: state.titleAge }),
          };
        if (message["type"] === "login.terms.hosts" && state.termsHosts !== undefined)
          return { ok: true, ...state.termsHosts };
        if (message["type"] === "login.responses") return { ok: true, ...state.responses };
        if (message["type"] === "login.choice-code.choose")
          return state.onChoose?.(message) ?? state.choose;
        if (message["type"] === "login.state" && typeof message["captchaWithinMs"] === "number") {
          // As the page does: answers once its CAPTCHA no longer shows unsolved or its signs
          // change, or at the bound.
          const bound = Date.now() + message["captchaWithinMs"];
          const signs = () =>
            typeof state.signs === "function" ? state.signs(message) : state.signs;
          const reading = () =>
            JSON.stringify([
              signs(),
              state.loaded,
              state.errorStatus,
              state.pagePresses,
              state.pageChanges?.(),
            ]);
          const first = reading();
          const waits = () => signs()?.["captchaUnsolved"] === true && reading() === first;
          while (Date.now() < bound && waits())
            // eslint-disable-next-line no-await-in-loop
            await new Promise((resolve) => setTimeout(resolve, 100));
          return { ok: false };
        }
        if (message["type"] === "login.state")
          return state.signs
            ? {
                ok: true,
                signs: typeof state.signs === "function" ? state.signs(message) : state.signs,
                loaded: state.loaded,
                ...(state.modal && message["own"] ? { modal: true } : {}),
                ...(state.errorStatus === undefined ? {} : { errorStatus: state.errorStatus }),
                ...(state.refusedStatus === undefined
                  ? {}
                  : { refusedStatus: state.refusedStatus }),
              }
            : { ok: false };
        if (message["type"] === "login.extract")
          return (
            state.extracted[message["page"] as string] ?? { ok: false, reason: "no-candidates" }
          );
        if (message["type"] === "login.execute") {
          // An advance's next step, measured just before the click or the first input.
          const next = message["next"] as
            | { require: string; targets: { value: string }[] }
            | undefined;
          const before =
            next && state.present && state.measures
              ? next.targets.map((entry) => stateOf(entry.value, next.require))
              : undefined;
          // And another layout's next steps on the same path (ADR 0060).
          const siblings = message["siblings"] as
            | { require: string; targets: { value: string }[] }[]
            | undefined;
          const siblingsBefore =
            siblings && state.present && state.measures
              ? siblings.map((sibling) =>
                  sibling.targets.map((entry) => stateOf(entry.value, sibling.require)),
                )
              : undefined;
          await state.onExecute?.(message, _tabId);
          const operation = message["operation"] as {
            operationId: string;
            document: { documentId: string };
          };
          return {
            ok: true,
            operationId: operation.operationId,
            documentId: operation.document.documentId,
            mutation: state.executeReply && !state.executeReply.ok ? "none" : "possible",
            ...(before && state.executeReply?.ok !== false ? { before } : {}),
            ...(siblingsBefore && state.executeReply?.ok !== false ? { siblingsBefore } : {}),
            ...state.executeReply,
          };
        }
        return { ok: true };
      },
      onRemoved: {
        addListener: (listener: (tabId: number) => void) => {
          state.removed.push(listener);
        },
      },
      onReplaced: {
        addListener: (listener: (added: number, removed: number) => void) => {
          state.replaced.push(listener);
        },
      },
    },
    windows: {
      getAll: async () => state.windows.map((incognito, id) => ({ id, incognito })),
      get: async (windowId: number) => ({
        id: windowId,
        focused: !state.unfocused.has(windowId - 100),
      }),
      onCreated: createBrowserEvent<[{ type?: string }]>(),
      onRemoved: {
        addListener: (listener: (windowId: number) => void) => {
          state.windowRemoved.push(listener);
        },
      },
    },
  };
  // WXT storage reads `chrome` when it loads.
  Object.assign(globalThis, { chrome: browser });
  return {
    state,
    browser,
    emitUpdated: (tabId: number, change: { url?: string; status?: string }) => {
      if (change.url) state.tabUrls[tabId] = change.url;
      browser.tabs.onUpdated.emit(tabId, change, {
        id: tabId,
        url: state.tabUrls[tabId] ?? state.pageUrl,
      });
    },
    emitCreated: (tab: { id?: number; openerTabId?: number; url?: string }) =>
      browser.tabs.onCreated.emit(tab),
  };
}
