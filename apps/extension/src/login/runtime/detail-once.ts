import {
  attemptPlan,
  isOnceDetail,
  namesSecretAnswer,
  QUESTION_MAX_LENGTH,
  refusedDetailKey,
  refusesDetail,
  resolveDetailSourceField,
  type DetailLink,
  type LocalSettings,
  type LoginFieldTarget,
  type RefusedDetailValue,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import { type AskedQuestion } from "../wire";
import { detailCandidates } from "../details";
import { type Authorized, type Execution, type LiveDocument } from "./types";
import { current, saveSession } from "./attempt";
import {
  answerSources,
  askedSource,
  confirmedQuestion,
  forgetDetail,
  reportDetail,
} from "./detail-fill";
import {
  keepRefused,
  linkRefused,
  proposalKey,
  proposedLink,
  type detailOwner,
} from "./detail-source";
import { itemRevision } from "./refused-passwords";
import { quietly } from "./session-store";
import type { Runtime } from "./state";

// The values a login sends without a link that the person confirmed, each once (ADR 0061
// amendment of 2026-12-30): a secret question's answer from the login item's own field named
// as the page's whole question, and a whole phone number. One the site refused is kept from
// every later login, in the owner's synced settings, by its field and its item's revision.

/** What names the value that a field holds now, never the value (`refusedDetailValueSchema`). */
type HeldValue = Omit<RefusedDetailValue, "refusedAt">;

/** The value `link`'s field holds now, or undefined for another detail or a field gone. */
function heldValue(
  connection: Pick<VaultConnectionMetadata, "items">,
  link: DetailLink,
): HeldValue | undefined {
  if (!isOnceDetail(link.detail)) return undefined;
  const item = connection.items.find((entry) => entry.id === link.source.itemId);
  const fieldId = item && resolveDetailSourceField(link.source.field, item.fields);
  // A custom field's ID ends in its place among the item's fields, the same on every device.
  const place = /^custom\.(?:.+\.)?(\d{1,3})$/u.exec(fieldId ?? "")?.[1];
  if (!item || (fieldId !== "identity.phone" && place === undefined)) return undefined;
  const { origin, provider, server, userId, itemId, detail } = link;
  return {
    origin,
    provider,
    server,
    userId,
    itemId,
    detail,
    source: {
      itemId: item.id,
      field: place === undefined ? "identity.phone" : Number(place),
      ...itemRevision(connection, item.id),
    },
  };
}

/** `heldValue` as this browser session keeps it while the settings may not hold it. */
const sessionKey = (value: HeldValue) =>
  JSON.stringify([refusedDetailKey(value), value.source.revisionDate ?? null]);

/**
 * Whether a login may not send the value of `link`'s field unasked: the site refused it, on
 * this device or another, and the item is unchanged since; or the person removed its link in
 * this browser session. One that no refusal could name is not sent either.
 */
export function refusedOnce(
  rt: Runtime,
  settings: Pick<LocalSettings, "refusedDetailValues">,
  connection: Pick<VaultConnectionMetadata, "items">,
  link: DetailLink,
): boolean {
  if (!isOnceDetail(link.detail)) return false;
  const held = heldValue(connection, link);
  return (
    !held ||
    rt.refusedProposals.has(proposalKey(rt, link)) ||
    rt.refusedProposals.has(sessionKey(held)) ||
    refusesDetail(settings.refusedDetailValues, held)
  );
}

/**
 * Keeps a refused value from every login, in this browser session from now on, and in the
 * synced settings once `removeRefused` wrote it, but for one refused in a private window.
 */
export function refuseValue(rt: Runtime, held: HeldValue, incognito: boolean | undefined): void {
  keepRefused(rt, sessionKey(held));
  if (incognito) return;
  rt.refusedValues.set(refusedDetailKey(held), {
    ...held,
    refusedAt: new Date().toISOString(),
  });
}

/** Refuses the value of a refused link's field, which its name may give without the link. */
export function refuseLinked(
  rt: Runtime,
  connection: Pick<VaultConnectionMetadata, "items">,
  link: DetailLink,
  incognito: boolean | undefined,
): void {
  const held = heldValue(connection, link);
  if (held) refuseValue(rt, held, incognito);
}

/** The refusals left once the person chose `links` and a login with them was confirmed. */
export function withoutChosen(
  values: readonly RefusedDetailValue[],
  connections: readonly VaultConnectionMetadata[],
  links: readonly DetailLink[],
): RefusedDetailValue[] {
  const chosen = new Set(
    links.flatMap((link) => {
      const held = connections
        .filter((entry) => entry.userId === link.userId && entry.server === link.server)
        .flatMap((connection) => heldValue(connection, link) ?? []);
      return held.map(refusedDetailKey);
    }),
  );
  return values.filter((entry) => !chosen.has(refusedDetailKey(entry)));
}

type Found = NonNullable<ReturnType<typeof detailOwner>>;
/** A field that answers a secret question, with what the page must ask beside its input. */
type Answer = {
  link: DetailLink;
  source: { itemId: string; fieldId: string };
  ask: AskedQuestion;
};

/**
 * The fields a login answers a secret question from: the links the person confirmed
 * (`answerSources`), and each of the login item's own custom fields by its name, which must
 * be the page's whole question. Those that may not be used stay among the named ones, as two
 * fields named after one question answer none.
 */
export function answerFields(
  rt: Runtime,
  authorized: Pick<Authorized, "settings" | "catalog">,
  found: Found,
): { linked: Answer[]; named: (Answer & { unusable: boolean; proposed?: true })[] } {
  const { settings, catalog } = authorized;
  const { owner, connection } = found;
  const item = connection.items.find((entry) => entry.id === owner.itemId);
  if (!item) return { linked: [], named: [] };
  const linked = answerSources(rt, authorized, found);
  const named = detailCandidates(
    settings,
    catalog,
    connection,
    "secret-answer",
    { host: new URL(owner.origin).hostname, loginItemId: owner.itemId },
    Infinity,
  ).flatMap(({ itemId, fieldId }) => {
    const name = item.fields.find((entry) => entry.id === fieldId)?.name;
    // The label of any secret question names none.
    if (!name || name.length > QUESTION_MAX_LENGTH || namesSecretAnswer(name)) return [];
    const link = proposedLink(rt, connection, owner, "secret-answer", { itemId, fieldId });
    if (!link) return [];
    const byPerson = linked.some((entry) => entry.source.fieldId === fieldId);
    return [
      {
        link,
        source: { itemId, fieldId },
        ask: { whole: name },
        unusable:
          linkRefused(rt, owner, link.detail, link.source.field) ||
          // A field the person linked to a question answers that one alone.
          confirmedQuestion(rt, settings, owner, item, fieldId) !== undefined ||
          (!byPerson && refusedOnce(rt, settings, connection, link)),
        ...(byPerson ? {} : { proposed: true as const }),
      },
    ];
  });
  return { linked, named };
}

/**
 * The field that answers the secret question the page asks beside `target`: a link's first,
 * else the one field named as the whole question, unless it may not be used. More names than
 * the document compares at once could hide a second one, so then none is used.
 */
export async function answerFor(
  rt: Runtime,
  live: LiveDocument,
  path: string,
  target: LoginFieldTarget,
  { linked, named }: ReturnType<typeof answerFields>,
): Promise<(Answer & { proposed?: true }) | undefined> {
  const confirmed = await askedSource(rt, live, path, target, linked);
  if (confirmed) return confirmed;
  if (named.length > 100) return undefined;
  const own = await askedSource(rt, live, path, target, named);
  return own?.unusable === false ? own : undefined;
}

/**
 * Keeps, for this tab, which field a login fills without a link, before its value goes to the
 * page: a refusal finds it there, also after a worker restart. A birth date's or the last four
 * digits' becomes the site's link once the login is confirmed, as a Fill's does; a value sent
 * once never does, as no person chose its field (ADR 0061 amendment of 2026-12-30). False when
 * the login ended meanwhile, which then keeps nothing.
 */
export async function keepProposed(
  rt: Runtime,
  run: Execution,
  handler: number,
  connection: VaultConnectionMetadata,
  link: DetailLink,
): Promise<boolean> {
  const { tabId } = run.live.document;
  await rt.vars.sessionLoaded;
  // A login that ended meanwhile was settled already: it keeps nothing.
  if (!current(rt, run)) return false;
  const once = heldValue(connection, link);
  const mine = (entry: { attemptId: string; handler: number }) =>
    entry.attemptId === run.metadata.id && entry.handler === handler;
  rt.pendingDetails.set(tabId, [
    ...(rt.pendingDetails.get(tabId) ?? []).filter((entry) => !mine(entry)),
    {
      tabId,
      attemptId: run.metadata.id,
      handler,
      connectionId: connection.id,
      link,
      proposed: true,
      ...(once ? { once } : {}),
    },
  ]);
  await quietly(rt, () => saveSession(rt));
  if (current(rt, run)) return true;
  const rest = (rt.pendingDetails.get(tabId) ?? []).filter((entry) => !mine(entry));
  if (rest.length) rt.pendingDetails.set(tabId, rest);
  else rt.pendingDetails.delete(tabId);
  await quietly(rt, () => saveSession(rt));
  return false;
}

/**
 * Gives a login's `run` in a new document the questions it answered in the documents before,
 * so a page that asks again or asks another question is told apart there too (ADR 0061). After
 * a worker restart only those answered without a link are known.
 */
export function keepAnswers(rt: Runtime, run: Execution, before: Execution | undefined): void {
  const answers = new Map(
    (rt.pendingDetails.get(run.live.document.tabId) ?? []).flatMap((entry) =>
      entry.attemptId === run.metadata.id && entry.proposed && entry.link.detail === "secret-answer"
        ? [[entry.handler, entry.link.source.field] as const]
        : [],
    ),
  );
  if (before?.metadata.id === run.metadata.id)
    for (const [handler, field] of before.answers ?? []) answers.set(handler, field);
  if (answers.size) run.answers = answers;
}

/**
 * Refuses the value a `detail` handler sent without a link when its page still stands after its
 * press, once such a press is waited for no more (`HELD_CLICK_WAIT_MS`): the page asks for it
 * still, in place, and the value is sent once. The agent of a managed browser is told as of a
 * page shown again.
 */
export async function refuseStaying(rt: Runtime, run: Execution): Promise<void> {
  const handler = attemptPlan(run.recipe, run.metadata)?.[run.metadata.stepIndex]?.handler;
  const { document } = run.live;
  const sent = (rt.pendingDetails.get(document.tabId) ?? []).some(
    (entry) => entry.attemptId === run.metadata.id && entry.handler === handler && entry.once,
  );
  if (handler === undefined || !sent) return;
  await forgetDetail(rt, run);
  if (current(rt, run)) reportDetail(rt, document, run.recipe, handler, "shown-again");
}
