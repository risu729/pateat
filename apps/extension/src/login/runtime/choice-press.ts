import * as v from "valibot";
import type { LoginDocument } from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import { choiceAuthorizeSchema, choiceCodeResultSchema, LOGIN_STEP_WAIT_MS } from "../wire";
import { report } from "./attempt";
import { watchOver } from "./attempt-state";
import { accountHere, choiceDocument, loginHere, type ChoiceAccount } from "./choice-account";
import { choiceBarred, claimChoice, settleChoice, type ChoiceKey } from "./choice-claims";
import type { ChoiceCodeWait } from "./choice-code";
import type { ChoiceClaim } from "./confirm-state";
import { noteChoicesSent } from "./credential-sent";
import { manualPending } from "./manual-scope";
import { identify } from "./messages";
import { explicitlyPicked, signInPermission } from "./page-permission";
import { heldSettings } from "./plan-2";
import type { Runtime } from "./state";
import { accountDestinationRefusal } from "./step-destination";
import type { LiveDocument, Sender } from "./types";

// Whether the button beside the pictures or checkboxes that a mail named is pressed once they are
// chosen (ADR 0092, third amendment of 2026-12-31; owner, 2026-12-31 13:14 UTC: the button may be
// pressed there too). The choosing is `choice-code.ts`'s; the document says whether its page is
// one to press (`choicePress`) and whether it took every choice. Whatever is in doubt leaves the
// button to the person, with the reason in the log.

/** The press after a wait's choices, in memory only. */
export type ChoicePressWork = {
  id: string;
  expiresAt: number;
  claim: ChoiceClaim;
  /** `pressed` once the document may press. */
  stage: "asked" | "pressed";
  /** The document is about to click the last choice, after which the page may go by itself. */
  last?: true;
};

type Answer = v.InferOutput<typeof choiceCodeResultSchema> | undefined;

/** Clicking up to 60 pictures, each for a frame or two, comes before the page's own quiet. */
const PRESS_LIMIT_MS = 2 * LOGIN_STEP_WAIT_MS;

function log(rt: Runtime, document: LoginDocument, outcome: "submitted" | "left", reason?: string) {
  const { tabId, origin } = document;
  report(rt, document, {
    type: "choice-press",
    tabId,
    origin,
    outcome,
    ...(reason ? { reason } : {}),
  });
}

/** What a press of the page would be claimed by, or undefined without a known login. */
export const choiceKey = ({
  page: { live },
  account: { connectionId, itemId },
  during,
  after,
}: ChoiceAccount): ChoiceKey | undefined => {
  const login = during?.id ?? after;
  return login === undefined
    ? undefined
    : {
        login,
        during: during !== undefined,
        account: JSON.stringify([live.document.origin, connectionId, itemId]),
        path: live.path,
      };
};

/**
 * Why the login or the way to the page leaves the button to the person. During a login it must
 * have sent its form and wait for what comes of it. Links or addresses alone must have led to the
 * page since the login's last step, during it too: a login may be watched on although it worked,
 * and what the person pressed since may be what the page asks for. The page right after that step
 * is reached by `link` (`loginActed`).
 */
async function leftHere(
  rt: Runtime,
  live: LiveDocument,
  { page, during }: ChoiceAccount,
): Promise<string | undefined> {
  const { document } = live;
  const { settings } = page.snapshot.snapshot;
  if (
    during?.fillOnly ||
    during?.signInFill ||
    (signInPermission(settings, page.live).permission === "fill" && !explicitlyPicked(rt, document))
  )
    return "fill-only";
  if (during) {
    if (during.failureShown) return "failure-shown";
    if (watchOver(during, Date.now())) return "login-over";
    if (
      !during.submissions ||
      !["awaiting-result", "reconciling", "watching"].includes(during.state) ||
      manualPending(rt, live)
    )
      return "login-busy";
  }
  const { documentId, tabId } = document;
  const reach =
    (await rt.options.pageReach?.of(tabId, { documentId, path: page.live.path })) ?? "unknown";
  return reach === "link" ? undefined : `reached-${reach}`;
}

/**
 * Asked right before the document is told to choose: what the command for it says of a press, or
 * undefined when the button stays with the person. That the page may be pressed is kept first.
 */
export async function prepareChoicePress(
  rt: Runtime,
  wait: ChoiceCodeWait,
  live: LiveDocument,
  here: ChoiceAccount,
): Promise<{ id: string; expiresAt: number; login?: true } | undefined> {
  const key = choiceKey(here);
  await rt.confirmFill.loaded;
  const left =
    (await leftHere(rt, live, here)) ??
    // The mail may be the one of a page before, which came late.
    (key === undefined ? "no-login" : (choiceBarred(rt, key) ?? (wait.late && "earlier-mail")));
  const claim = !left && key ? await claimChoice(rt, key) : undefined;
  if (!claim) {
    log(rt, wait.document, "left", left || "claim");
    return undefined;
  }
  const work: ChoicePressWork = {
    id: newId(),
    expiresAt: Date.now() + PRESS_LIMIT_MS,
    claim,
    stage: "asked",
  };
  wait.press = work;
  const { id, expiresAt } = work;
  return { id, expiresAt, ...(claim.during ? { login: true } : {}) };
}

/** The page may send the choices from now on, so what the tab shows next says what became of them. */
export function keepPressed(rt: Runtime, { document }: ChoiceCodeWait, press: ChoicePressWork) {
  const { tabId, documentId, origin } = document;
  rt.choicePresses.set(tabId, { id: press.id, claim: press.claim, origin, documentId });
}

/** The site has the choices: what follows is the login's, or was reached by a pressed button. */
function noteSent(rt: Runtime, { document }: ChoiceCodeWait, { claim }: ChoicePressWork): void {
  const { tabId } = document;
  if (!claim.during) {
    void rt.options.pageReach?.acted(tabId);
    return;
  }
  const login = loginHere(rt, tabId);
  if (login?.id === claim.login) noteChoicesSent(rt, login, document, claim.path);
}

/**
 * Notes and logs what became of the press, by the document's answer or without one, and says
 * whether the choices were sent. Without an answer the page left, as the press has it do, or the
 * last choice may have.
 */
export function choicePressEnded(rt: Runtime, wait: ChoiceCodeWait, answer: Answer): boolean {
  const { press, document } = wait;
  if (!press) return false;
  delete wait.press;
  const byItself = () => {
    // The next page may have announced itself already, and is not the one that sent them.
    if (press.stage === "asked" && choiceDocument(rt, wait)) noteSent(rt, wait, press);
    log(rt, document, "submitted", "by-itself");
    return true;
  };
  if (answer?.press?.ok) {
    if (answer.press.itself) return byItself();
    log(rt, document, "submitted");
    return true;
  }
  if (!answer) {
    if (press.stage === "pressed") {
      log(rt, document, "submitted");
      return true;
    }
    if (press.last) return byItself();
  }
  if (rt.choicePresses.get(document.tabId)?.id === press.id)
    rt.choicePresses.delete(document.tabId);
  void settleChoice(rt, press.claim, "unsent");
  const refused = answer?.press?.ok === false ? answer.press.reason : undefined;
  log(rt, document, "left", refused ?? (answer ? "not-chosen" : "page-left"));
  return false;
}

/** Works on the document's question before the press, or answers undefined for another message. */
export function choicePressMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<boolean> | undefined {
  const asked = v.safeParse(choiceAuthorizeSchema, message);
  return asked.success ? authorize(rt, asked.output, sender).catch(() => false) : undefined;
}

/**
 * Whether the page may press its button now: everything it was allowed under is read anew, its
 * form goes only where the login's item allows (ADR 0051), and the wait is still the tab's.
 * Answered true once.
 */
async function authorize(
  rt: Runtime,
  { token, pressId, destinations }: v.InferOutput<typeof choiceAuthorizeSchema>,
  sender: Sender,
): Promise<boolean> {
  const document = await identify(rt, sender);
  if (document?.frameId !== 0) return false;
  const { tabId, origin } = document;
  const wait = rt.choiceCodes.get(tabId);
  const press = wait?.press;
  const live = wait && choiceDocument(rt, wait);
  const asks = () =>
    wait !== undefined &&
    press?.id === pressId &&
    press.stage === "asked" &&
    wait.press === press &&
    !wait.ended &&
    rt.choiceCodes.get(tabId) === wait &&
    choiceDocument(rt, wait) === live &&
    Date.now() < press.expiresAt;
  if (!live || !press || live.token !== token || !asks()) return false;
  if (live.document.documentId !== document.documentId) return false;
  const here = await accountHere(rt, live);
  const now = here && choiceKey(here);
  if (
    !here ||
    JSON.stringify({ ...now, state: "sent" }) !== JSON.stringify(press.claim) ||
    here.account.connectionId !== wait.account.connectionId ||
    here.account.itemId !== wait.account.itemId ||
    (await leftHere(rt, live, here)) !== undefined
  )
    return false;
  const account = { origin, connectionId: here.account.connectionId, itemId: here.account.itemId };
  const policyRevision = here.page.snapshot.snapshot.revision;
  for (const value of destinations) {
    const destination = URL.parse(value);
    if (
      !destination ||
      // eslint-disable-next-line no-await-in-loop
      (await accountDestinationRefusal(rt, { origin, account, policyRevision }, destination, () =>
        heldSettings(rt),
      )) !== undefined
    )
      return false;
  }
  if (!asks()) return false;
  if (press.claim.during && loginHere(rt, tabId)?.id !== press.claim.login) return false;
  press.stage = "pressed";
  keepPressed(rt, wait, press);
  noteSent(rt, wait, press);
  return true;
}
