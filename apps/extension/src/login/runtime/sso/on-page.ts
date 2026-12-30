import * as v from "valibot";
import {
  headingPasskeyButton,
  normalizeSsoLabel,
  signsInWithPasskey,
  ssoMappingKey,
  type LoginAccount,
} from "@pateat/contracts";
import { portable, resolveAccount, type Saved } from "../../sso-choice-model";
import { idpNames, signInOffer, signInPage, type IdpNames } from "../../sso-entry-label";
import {
  ssoControlsResultSchema,
  type SsoControl,
  type SsoControls,
} from "../../sso-operation-wire";
import type { SafeSsoMethod } from "../../sso-vault";
import { observationSchema } from "../../wire";
import { send } from "../attempt";
import { parkedFor } from "../passkey";
import { passkeyRequirement } from "../passkey-first";
import { frameKey } from "../steps";
import type { Runtime } from "../state";
import type { LiveDocument } from "../types";
import { inspectSsoTarget, ssoObservation } from "./entry";

/**
 * What of the item's ways to sign in the login page lacks, for the automatic order of an
 * item with SSO methods (owner, 2026-12-25, ADR 0085): a passkey, `SSO`, `SSO 2` and so on,
 * then the password. The order leaves a way out only when it is not on the page, never
 * because a sign-in with it failed. Everything is read on the device, from every button and
 * link the page shows (`login.sso.controls`); a page that cannot be read in full leaves
 * nothing out.
 */
export type OnPage = {
  /** The numbers of the SSO methods to take as shown: `seen`, and those that were not read. */
  shown: ReadonlySet<number>;
  /** The numbers of those whose button shows on a page that signs in (`signInPage`). */
  seen: ReadonlySet<number>;
  /**
   * The numbers of those nothing on the page names. One in neither set is only named, as
   * by a "Google" link: it keeps its place in the order, and the service says whether the
   * page has a button for it.
   */
  absent: ReadonlySet<number>;
  /**
   * The number of the one method whose button may name no provider, on a page that signs in
   * and names none of the methods (ADR 0085, amended 2026-12-25): the one a stored entry
   * shows for, or else the first. The service tells such a button, as of an organisation's
   * single sign-on, by the page's words.
   */
  unnamed: ReadonlySet<number>;
  /** The page neither shows a passkey button nor asks for a passkey. */
  passkeyAbsent: boolean;
};
/** A page that cannot say what it lacks: every method counts as shown. */
const everyWay = (methods: readonly SafeSsoMethod[]): OnPage => ({
  shown: new Set(methods.map(({ method }) => method.number)),
  seen: new Set(),
  absent: new Set(),
  unnamed: new Set(),
  passkeyAbsent: false,
});

/** How long a page has to show the first way it lacks, or to ask for a passkey by itself. */
const LATE_WAY_MS = 1000;

/** Every button and link the page shows, now or at its next change within `changeWithinMs`. */
async function readControls(
  rt: Runtime,
  live: LiveDocument,
  changeWithinMs?: number,
): Promise<SsoControls | undefined> {
  const parsed = v.safeParse(
    ssoControlsResultSchema,
    await send(rt, live, {
      type: "login.sso.controls",
      ...(changeWithinMs ? { changeWithinMs } : {}),
    }).catch(() => undefined),
  );
  return parsed.success && rt.documents.get(frameKey(live.document)) === live
    ? parsed.output
    : undefined;
}

const names = ({ label, name, hints }: SsoControl) => [
  ...(label ? [label] : []),
  ...(name ? [name] : []),
  ...(hints ?? []),
];
/**
 * What a control says of a method: a button that names its provider is one to sign in with
 * it, and so is a link that says so; a link may as well lead to the provider's own pages.
 */
function saysOf(control: SsoControl, label: string, idp: IdpNames | undefined) {
  const said = names(control).map((text) => signInOffer(text, label, idp));
  if (said.includes("offers") || (control.role === "button" && said.includes("names")))
    return "shown";
  return said.includes("names") ? "named" : undefined;
}

/** The names of the provider a bracket method's saved mapping leads to. */
function providerNames(
  saved: Saved,
  account: LoginAccount,
  method: SafeSsoMethod,
): IdpNames | undefined {
  const site = portable(saved, account);
  const key = site && ssoMappingKey({ ...site, method: method.method.number });
  const mapping = saved.snapshot.settings.ssoMappings?.find(
    (entry) => ssoMappingKey(entry) === key,
  );
  const idp = mapping && resolveAccount(saved, mapping.idp);
  const item =
    idp &&
    saved.catalog.connections
      .find((entry) => entry.id === idp.connectionId)
      ?.items.find((entry) => entry.id === idp.itemId);
  return mapping
    ? idpNames({
        origin: mapping.idp.origin,
        pageOrigin: account.origin,
        itemName: item?.label,
        uris: item?.allowedOrigins ?? [],
      })
    : undefined;
}

/** Whether a stored SSO entry for `label` shows on the page and can be pressed. */
async function storedEntry(rt: Runtime, live: LiveDocument, label: string): Promise<boolean> {
  const heads = (await rt.recipes.sso?.(live.document.origin, live.path)) ?? [];
  const targets = heads.flatMap((head) =>
    head.sso.layouts.flatMap((layout) =>
      layout.entries
        .filter((entry) => normalizeSsoLabel(entry.label) === normalizeSsoLabel(label))
        .map((entry) => entry.target),
    ),
  );
  for (const target of targets)
    // oxlint-disable-next-line no-await-in-loop -- the first entry that shows decides
    if (await inspectSsoTarget(rt, live, target)) return true;
  return false;
}

/** Whether a passkey button of the origin's recipes for this path shows. */
async function storedPasskey(rt: Runtime, live: LiveDocument): Promise<boolean> {
  const recipes = (await rt.recipes.routes?.(live.document.origin)) ?? [];
  const buttons = recipes
    .flatMap((recipe) => [
      ...(recipe.passkey ? [{ ...recipe.passkey, require: "passkey-button" as const }] : []),
      ...(recipe.handlers ?? []).flatMap((handler) =>
        handler.kind === "passkey"
          ? [{ ...handler, require: passkeyRequirement(recipe, handler) }]
          : [],
      ),
    ])
    .filter((button) => button.path === live.path)
    .slice(0, 24);
  if (!buttons.length) return false;
  const page = v.safeParse(
    observationSchema,
    await send(rt, live, {
      type: "login.observe",
      path: live.path,
      targets: buttons.map(({ target }) => target),
      require: buttons.map(({ require }) => require),
    }).catch(() => undefined),
  );
  return page.success && page.output.targets.includes("unique");
}

/** Whether the page shows a passkey button among its `controls`, or asks for a passkey. */
const offersPasskey = async (
  rt: Runtime,
  live: LiveDocument,
  controls: readonly SsoControl[],
): Promise<boolean> =>
  parkedFor(rt, live.document) !== undefined ||
  controls.some((control) =>
    names(control).some((text) =>
      signsInWithPasskey({
        role: control.role,
        label: text,
        target: { by: "text", value: text },
      }),
    ),
  ) ||
  (await headingPasskey(rt, live)) ||
  (await storedPasskey(rt, live));

/**
 * Whether the page offers a passkey now, by the same rules as for an item with SSO methods. A
 * page that cannot be read in full, or shows no button or link, counts as offering one.
 */
export async function passkeyOnPage(rt: Runtime, live: LiveDocument): Promise<boolean> {
  const page = await readControls(rt, live);
  return !page?.complete || !page.controls.length || offersPasskey(rt, live, page.controls);
}

/** What of the ways the page's `controls` lack. */
async function lacking(
  rt: Runtime,
  live: LiveDocument,
  controls: readonly SsoControl[],
  ways: Ways,
): Promise<OnPage> {
  const seen = new Set<number>();
  const signsIn = signInPage(controls.flatMap(names));
  const absent = new Set<number>();
  const stored: number[] = [];
  for (const { number, label, idp } of ways.methods) {
    const said = new Set(controls.map((control) => saysOf(control, label, idp)));
    if (said.has("shown")) seen.add(number);
    // oxlint-disable-next-line no-await-in-loop -- one page is read for one method at a time
    else if (await storedEntry(rt, live, label)) {
      seen.add(number);
      if (!said.has("named")) stored.push(number);
    } else if (!said.has("named")) absent.add(number);
  }
  const namesNone =
    signsIn && !ways.unread.length && absent.size + stored.length === ways.methods.length;
  const nameless = !namesNone ? [] : stored.length ? stored : [...absent];
  const passkeyAbsent = ways.passkey && !(await offersPasskey(rt, live, controls));
  return {
    shown: new Set([...ways.unread, ...seen]),
    seen: signsIn ? seen : new Set(),
    absent,
    unnamed: new Set(nameless.length ? [Math.min(...nameless)] : []),
    passkeyAbsent,
  };
}

/** Whether the page's button is a passkey's by the page's heading alone, as "Continue" is. */
async function headingPasskey(rt: Runtime, live: LiveDocument): Promise<boolean> {
  const observation = (await ssoObservation(rt, live))?.observation;
  return !!observation?.candidates.some(
    (candidate) =>
      candidate.role === "button" && headingPasskeyButton(candidate, observation.headings),
  );
}

/** Whether the page shows the first way of the order, so nothing after it is asked about. */
const firstShows = (page: OnPage, ways: Ways) =>
  ways.passkey
    ? !page.passkeyAbsent
    : ways.methods.length > 0 &&
      !page.absent.has(Math.min(...ways.methods.map(({ number }) => number)));

type Ways = {
  methods: { number: number; label: string; idp: IdpNames | undefined }[];
  /** The numbers of the methods whose entry the offer itself looks for, as a URL form's. */
  unread: number[];
  passkey: boolean;
};

/**
 * Reads what the page offers. `passkey`: the item holds a discoverable one to look for.
 * `waits`: a page that lacks the first way of the order may still draw it, or ask for a
 * passkey, within `LATE_WAY_MS`; it is read again at each of its changes until then.
 */
export async function waysOnPage(
  rt: Runtime,
  live: LiveDocument,
  saved: Saved,
  account: LoginAccount,
  methods: readonly SafeSsoMethod[],
  { passkey, waits }: { passkey: boolean; waits: boolean },
): Promise<OnPage> {
  const ways: Ways = { methods: [], unread: [], passkey };
  for (const method of methods) {
    const { number } = method.method;
    if (method.form === "bracket" && method.label)
      ways.methods.push({
        number,
        label: method.label,
        idp: providerNames(saved, account, method),
      });
    else ways.unread.push(number);
  }
  const all = everyWay(methods);
  // A URL form's entry is looked for by the offer itself, so without a passkey to look for
  // there is nothing to read.
  if (!ways.methods.length && !passkey) return all;
  const until = Date.now() + (waits ? LATE_WAY_MS : 0);
  let read: { controls: string; lacks: OnPage } | undefined;
  let page = await readControls(rt, live);
  for (;;) {
    if (!page?.complete) return all;
    const { controls } = page;
    const now = JSON.stringify(controls);
    // The recipes and the headings are read again only when the page's controls changed.
    if (controls.length && (read?.controls !== now || parkedFor(rt, live.document)))
      // oxlint-disable-next-line no-await-in-loop -- each reading follows the page's last change
      read = { controls: now, lacks: await lacking(rt, live, controls, ways) };
    const left = until - Date.now();
    if (read && (left <= 0 || firstShows(read.lacks, ways))) return read.lacks;
    // A page that never shows a button or link says nothing of what it lacks.
    if (left <= 0) return all;
    // oxlint-disable-next-line no-await-in-loop -- the page's own change ends the wait
    page = await readControls(rt, live, left);
  }
}
