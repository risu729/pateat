import * as v from "valibot";
import {
  attemptPlan,
  detailKey,
  detailQuestionKey,
  detailSourceFieldKey,
  sameDetailOwner,
  handlerSteps,
  manualDetails,
  sameLoginTarget,
  detailFieldInputs,
  resolveDetailSourceField,
  customFieldReference,
  detailLinkSchema,
  addRefusedDetails,
  isOnceDetail,
  namesSecretAnswer,
  refusedDetailKey,
  type RefusedDetailValue,
  type DetailLink,
  type LoginFieldTarget,
  type SignInDetail,
  type LoginAccount,
  type LoginDocument,
  type LoginRecipe,
  type LocalSettings,
  type VaultCatalog,
  type VaultConnectionMetadata,
  type VaultItemMetadata,
} from "@pateat/contracts";
import { askedText, type LoginSecretKind, type AskedQuestion } from "../wire";
import { RemoteReadError, type LoginFieldSource } from "../vault";
import {
  detailCandidates,
  detailFieldIds,
  detailFieldLabel,
  detailFieldValues,
  detailValue,
  givingFields,
  isPersonalDetail,
  linkedField,
  MAX_DETAIL_CANDIDATES,
  savedDetailLink,
  savedDetailLinks,
  type DetailCandidate,
  type DetailFillValue,
  type DetailOwner,
  unlinkedDetail,
  waitsForMasterPassword,
} from "../details";
import {
  type DetailSourceField,
  type Execution,
  type DetailHandler,
  type DetailWait,
  type Authorized,
  type LiveDocument,
} from "./types";
import { type LoginReport, unfilledDetails } from "./report";
import { report, current, send, saveSession, loginElsewhere } from "./attempt";
import { allowed } from "./plan-2";
import { detailSite } from "./master-password";
import { observe } from "./reconcile";
import { readField } from "./field-read";
import {
  answerFields,
  answerFor,
  keepProposed,
  refusedOnce,
  refuseLinked,
  refuseValue,
  withoutChosen,
} from "./detail-once";
import { quietly } from "./session-store";
import { lastPressed } from "./steps";
import type { Runtime } from "./state";

// A secret question's answer has a link per question field; the other details one each.
export const refusalKey = (
  _rt: Runtime,
  owner: DetailOwner,
  detail: SignInDetail,
  field?: DetailSourceField,
) => detailKey(owner, detail, field);

/**
 * Whether the site refused the value of `owner`'s link for `detail`, so no login uses the link:
 * one still to be removed, or one refused in a private window, which stays in the settings.
 */
export const linkRefused = (
  rt: Runtime,
  owner: DetailOwner,
  detail: SignInDetail,
  field?: DetailSourceField,
): boolean => {
  const key = refusalKey(rt, owner, detail, field);
  return rt.refusedDetails.has(key) || rt.refusedProposals.has(key);
};

/** Lets logins use a link again that the person chose once more. */
export function acceptLink(
  rt: Runtime,
  owner: DetailOwner,
  detail: SignInDetail,
  field?: DetailSourceField,
): void {
  const key = refusalKey(rt, owner, detail, field);
  rt.refusedDetails.delete(key);
  rt.refusedProposals.delete(key);
}

/**
 * The link a login makes from a field that gives a birth date or phone number without one
 * (`givingFields`, ADR 0061): its item and the field, a custom one by its reference.
 * Undefined when the field has no reference.
 */
export function proposedLink(
  _rt: Runtime,
  connection: VaultConnectionMetadata,
  owner: DetailOwner,
  detail: SignInDetail,
  source: { itemId: string; fieldId: string },
): DetailLink | undefined {
  const item = connection.items.find((entry) => entry.id === source.itemId);
  const reference = source.fieldId.startsWith("custom.")
    ? item && customFieldReference(item.fields, source.fieldId)
    : source.fieldId;
  const field = v.safeParse(detailLinkSchema.entries.source.entries.field, reference);
  return field.success
    ? {
        ...owner,
        detail,
        source: { itemId: source.itemId, field: field.output },
      }
    : undefined;
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** A refused proposal of the login item's `detail` from one field (`refusedProposals`). */
export const proposalKey = (_rt: Runtime, link: DetailLink) =>
  JSON.stringify([
    detailKey(link, link.detail),
    link.source.itemId,
    detailSourceFieldKey(link.source.field),
  ]);

/**
 * Keeps a login from filling `link`'s field unasked again in this browser session (ADR
 * 0061), once the site refused it or the person removed it. The popup still offers it. The
 * oldest of the 256 kept go first.
 */
export function declineProposal(rt: Runtime, link: DetailLink): void {
  keepRefused(rt, proposalKey(rt, link));
}

/** Keeps `key` among the refusals of this browser session, which are never synced. */
export function keepRefused(rt: Runtime, key: string): void {
  rt.refusedProposals.delete(key);
  rt.refusedProposals.add(key);
  if (rt.refusedProposals.size > 256)
    rt.refusedProposals.delete(rt.refusedProposals.values().next().value!);
}

/**
 * The fields a login may fill a birth date or phone number from without a link
 * (`givingFields`), read as the fill reads them. Another item than the login's with
 * Bitwarden's re-prompt is not read to choose, on any site, unless the login holds the
 * master password, so nothing is read when it is one of several. The result is kept while
 * the candidates and the vault stay the same, so the fill after the input's choice reads only
 * its own field. Empty when the values read allow no fill, undefined when none can tell.
 */
async function readGivingFields(
  rt: Runtime,
  run: Execution,
  { settings, catalog }: Pick<Authorized, "settings" | "catalog">,
  { owner, connection }: NonNullable<ReturnType<typeof detailOwner>>,
  detail: SignInDetail,
): Promise<DetailCandidate[] | undefined> {
  if (!isPersonalDetail(detail)) return undefined;
  const candidates = detailCandidates(
    settings,
    catalog,
    connection,
    detail,
    { host: new URL(owner.origin).hostname, loginItemId: owner.itemId },
    MAX_DETAIL_CANDIDATES + 1,
  );
  // More than are ever read for one detail: one left out may give another value.
  if (!candidates.length || candidates.length > MAX_DETAIL_CANDIDATES) return undefined;
  const ids = candidates.map(({ itemId, fieldId }) => [itemId, fieldId]);
  const key = JSON.stringify([detail, connection.snapshotId, ids]);
  const known = run.givingFields?.get(key);
  if (known) return known;
  const { verified } = detailSite(rt, run.metadata.id, connection.id, run.live.url);
  const reprompted = new Set(
    connection.items.flatMap(({ id, reprompt }) =>
      reprompt && !verified && id !== owner.itemId ? [id] : [],
    ),
  );
  // The login item's own whole phone number is used whatever another item holds.
  const own = detail === "phone-number" && candidates[0]!.itemId === owner.itemId;
  if (!own && candidates.some(({ itemId }) => reprompted.has(itemId)))
    return candidates.length === 1 ? candidates : undefined;
  let unread = false;
  const giving = await givingFields(
    detail,
    candidates,
    async ({ itemId, fieldId }) => {
      const read =
        current(rt, run) && !reprompted.has(itemId)
          ? await readDetail(
              (request) => readField(rt, run, request, itemId !== owner.itemId),
              run.metadata.account,
              connection,
              detail,
              itemId,
              fieldId,
            ).catch(() => undefined)
          : undefined;
      unread ||= read === undefined;
      return read?.[0];
    },
    owner.itemId,
  );
  if (unread) return giving.length ? giving : undefined;
  (run.givingFields ??= new Map()).set(key, giving);
  return giving;
}

/**
 * The field a login fills `detail` from (ADR 0061): its saved link's, unless the site
 * refused it; else, for a birth date or phone number without a link the device may read,
 * the first field that gives it, while no other gives another value (`readGivingFields`,
 * owner 2026-11-21 10:12 UTC), with the link it makes, unless the site refused that value in
 * this browser session. `unreadable` when the fields were read and allow no fill.
 */
export async function detailSource(
  rt: Runtime,
  run: Execution,
  authorized: Pick<Authorized, "settings" | "catalog">,
  found: NonNullable<ReturnType<typeof detailOwner>>,
  detail: Exclude<SignInDetail, "secret-answer">,
): Promise<{ itemId: string; fieldId: string; proposed?: DetailLink } | "unreadable" | undefined> {
  const { owner, connection } = found;
  const link = savedDetailLink(authorized.settings, owner, detail);
  // A refused link's value is not filled again, from its field or as the only one.
  if (link && linkRefused(rt, owner, detail)) return undefined;
  const linked = link && linkedField(authorized.settings, authorized.catalog, connection, link);
  // A link the device may no longer read, as one to another site's login item, gives
  // way to a field that gives the detail.
  if (linked) return linked;
  const fields = await readGivingFields(rt, run, authorized, found, detail);
  if (!fields) return undefined;
  if (!fields.length) return "unreadable";
  const giving = fields.flatMap(({ itemId, fieldId }) => {
    const proposed = proposedLink(rt, connection, owner, detail, { itemId, fieldId });
    return proposed ? [{ itemId, fieldId, proposed }] : [];
  });
  // Fields that give the same value are refused together.
  return giving.some(
    ({ proposed }) =>
      rt.refusedProposals.has(proposalKey(rt, proposed)) ||
      refusedOnce(rt, authorized.settings, connection, proposed),
  )
    ? undefined
    : giving[0];
}

/** The login item a run's links belong to, or none while its vault account is unknown. */
export function detailOwner(
  _rt: Runtime,
  login: Pick<LoginAccount, "connectionId" | "itemId" | "origin">,
  catalog: VaultCatalog,
): { owner: DetailOwner; connection: VaultConnectionMetadata } | undefined {
  const connection = catalog.connections.find((entry) => entry.id === login.connectionId);
  if (!connection?.userId) return undefined;
  return {
    owner: {
      origin: login.origin,
      provider: connection.provider,
      server: connection.server,
      userId: connection.userId,
      itemId: login.itemId,
    },
    connection,
  };
}

/** Reports a `login.handler` outcome about a `detail` handler (ADR 0061). */
export function reportDetail(
  rt: Runtime,
  document: LoginDocument,
  recipe: LoginRecipe,
  handler: number,
  outcome: Extract<
    Extract<LoginReport, { type: "handler" }>["outcome"],
    `detail-${string}` | "shown-again"
  >,
): void {
  const entry = recipe.handlers?.[handler];
  report(rt, document, {
    type: "handler",
    tabId: document.tabId,
    origin: document.origin,
    recipeId: recipe.id,
    recipeRevision: recipe.revision,
    handler,
    kind: "detail",
    outcome,
    steps: entry ? handlerSteps(entry).length : 0,
    ...(entry ? unfilledDetails(entry, outcome) : {}),
  });
}

/**
 * Which input of a shown `detail` handler a login fills (ADR 0061): the first whose
 * detail Pateat fills, that is writable now, and that has a saved link to a field the
 * device may read or a field that gives it without one (`detailSource`). Undefined when
 * none is.
 */
export async function detailInput(
  rt: Runtime,
  run: Execution,
  handler: DetailHandler,
  waiting?: (wait: DetailWait) => void,
): Promise<number | undefined> {
  const authorized = await allowed(rt, run);
  if (!authorized) return undefined;
  const found = detailOwner(rt, run.metadata.account, authorized.catalog);
  if (!found) return undefined;
  const answers = answerFields(rt, authorized, found);
  const site = detailSite(rt, run.metadata.id, found.connection.id, run.live.url);
  const asked = handler.fields.flatMap((field, index) => {
    const { detail } = field;
    if (
      manualDetails.includes(detail) ||
      (detail === "secret-answer" && !answers.linked.length && !answers.named.length)
    )
      return [];
    // A value split over several inputs needs every one of them (ADR 0061).
    return [{ index, detail, targets: detailFieldInputs(field).map((input) => input.target) }];
  });
  if (!asked.length) return undefined;
  const targets = asked.flatMap((entry) => entry.targets);
  const observed = await observe(
    rt,
    run,
    targets,
    targets.map(() => "settable" as const),
  );
  // The page's own path, as `enterHandler` matched it: a same-document URL change may
  // not have reached `run.live.path` yet.
  if (!observed || observed.path !== handler.path) return undefined;
  let first = 0;
  // The first input whose linked item waits for the master password, when no other fits.
  let waits: DetailWait | undefined;
  // The vault is read for one input after another, so a login that fills the first reads
  // nothing for the rest.
  /* eslint-disable no-await-in-loop */
  for (const { index, detail, targets: inputs } of asked) {
    const states = observed.targets.slice(first, first + inputs.length);
    first += inputs.length;
    if (states.some((state) => state !== "unique")) continue;
    if (detail === "secret-answer") {
      // An answer input needs one of the item's question fields to be the page's question.
      if (await answerFor(rt, run.live, handler.path, inputs[0]!, answers)) return index;
      if (!current(rt, run)) return undefined;
      continue;
    }
    const source = await detailSource(rt, run, authorized, found, detail);
    if (!current(rt, run)) return undefined;
    if (!source || source === "unreadable") continue;
    // A linked item with Bitwarden's re-prompt is read only once this login holds the
    // master password (owner, 2026-10-23 21:50 UTC).
    const { itemId, fieldId, proposed } = source;
    const item = found.connection.items.find((entry) => entry.id === itemId);
    if (!item || !waitsForMasterPassword(authorized.settings, item, found.owner.itemId, site))
      return index;
    waits ??= {
      detail,
      itemId,
      fieldId,
      targets: inputs,
      ...(proposed ? { proposed: true } : {}),
    };
  }
  /* eslint-enable no-await-in-loop */
  if (waits) waiting?.(waits);
  return undefined;
}

/**
 * What the page must show beside an answer input for a field (ADR 0061): the question the
 * owner confirmed for it, as one whole question, when there is one; else its name.
 */
export const askOf = (_rt: Runtime, name: string, question: string | undefined): AskedQuestion =>
  question === undefined ? { name } : { question };

/**
 * The login item's saved links for secret questions' answers that the device may read
 * and the site has not refused, each with what the page must show beside its input
 * (`askOf`).
 */
export function answerSources(
  rt: Runtime,
  authorized: Pick<Authorized, "settings" | "catalog">,
  found: NonNullable<ReturnType<typeof detailOwner>>,
) {
  return savedDetailLinks(authorized.settings, found.owner, "secret-answer").flatMap((link) => {
    if (linkRefused(rt, found.owner, link.detail, link.source.field)) return [];
    const source = linkedField(authorized.settings, authorized.catalog, found.connection, link);
    return source?.name
      ? [
          {
            link,
            source,
            ask: askOf(rt, source.name, link.question),
          },
        ]
      : [];
  });
}

/**
 * The question the owner confirmed for the login item's answer field `fieldId`, saved
 * with its link (ADR 0061), or none.
 */
export function confirmedQuestion(
  _rt: Runtime,
  policy: Pick<LocalSettings, "detailLinks">,
  owner: DetailOwner,
  item: Pick<VaultItemMetadata, "fields">,
  fieldId: string,
): string | undefined {
  return savedDetailLinks(policy, owner, "secret-answer").find(
    (link) =>
      link.source.itemId === owner.itemId &&
      resolveDetailSourceField(link.source.field, item.fields) === fieldId,
  )?.question;
}

/**
 * Which of `sources` is the question the page asks beside `target` (ADR 0061), each by
 * what `askOf` gives, which the document compares with its own text, which never leaves
 * it.
 */
export async function askedSource<T extends { ask: AskedQuestion }>(
  rt: Runtime,
  live: LiveDocument,
  path: string,
  target: LoginFieldTarget,
  sources: readonly T[],
): Promise<T | undefined> {
  const named = sources.filter(({ ask }) => askedText(ask).length <= 200).slice(0, 100);
  if (!named.length) return undefined;
  const answer = v.safeParse(
    v.object({
      ok: v.literal(true),
      index: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
    }),
    await send(rt, live, {
      type: "login.detail.question",
      path,
      target,
      names: named.map(({ ask }) => ask),
    }).catch(() => undefined),
  );
  return answer.success && answer.output.index !== undefined
    ? named[answer.output.index]
    : undefined;
}

/**
 * Whether the page now asks, beside an answer input of `handler`, the recipe's `index`, another
 * of the login item's questions than the one whose answer this login filled (ADR 0061). The
 * surest reading goes first: for an answer sent for a field named as the page's whole question,
 * whole names, then questions the person confirmed; for a link's, the other way round. A name
 * that the text around the input merely contains, as a heading or the answer's own label, counts
 * last, for a link's answer alone, and only once its own question is gone: a refusal taken for a
 * new question would let the next login send the answer again.
 */
export async function asksAnotherQuestion(
  rt: Runtime,
  run: Execution,
  handler: DetailHandler,
  index: number,
  answered: DetailSourceField,
): Promise<boolean> {
  const authorized = await allowed(rt, run);
  if (!authorized) return false;
  const found = detailOwner(rt, run.metadata.account, authorized.catalog);
  const item = found?.connection.items.find((entry) => entry.id === run.metadata.account.itemId);
  if (!found || !item) return false;
  const answeredId = resolveDetailSourceField(answered, item.fields);
  const questions = detailCandidates(
    authorized.settings,
    authorized.catalog,
    found.connection,
    "secret-answer",
    { host: new URL(run.metadata.account.origin).hostname, loginItemId: item.id },
    Infinity,
  ).flatMap(({ fieldId }) => {
    const name = item.fields.find((entry) => entry.id === fieldId)?.name;
    const question = confirmedQuestion(rt, authorized.settings, found.owner, item, fieldId);
    return name ? [{ fieldId, name, ask: askOf(rt, name, question) }] : [];
  });
  const confirmed = questions.filter(({ ask }) => "question" in ask);
  const named = questions.filter(({ ask }) => "name" in ask);
  // The label of any secret question names none.
  const other = named.filter(
    ({ fieldId, name }) => fieldId !== answeredId && !namesSecretAnswer(name),
  );
  const own = named.filter(({ fieldId }) => fieldId === answeredId);
  const wholes = [...own, ...other].map(({ fieldId, name }) => ({ fieldId, ask: { whole: name } }));
  const byName = (rt.pendingDetails.get(run.live.document.tabId) ?? []).some(
    (entry) => entry.once && entry.attemptId === run.metadata.id && entry.handler === index,
  );
  const readings = byName ? [wholes, confirmed] : [confirmed, wholes, own, other];
  /* eslint-disable no-await-in-loop -- one input and reading at a time, as in `detailInput` */
  for (const field of handler.fields) {
    if (field.detail !== "secret-answer" || "parts" in field) continue;
    for (const reading of readings) {
      const asked = await askedSource<{ fieldId: string; ask: AskedQuestion }>(
        rt,
        run.live,
        handler.path,
        field.target,
        reading,
      );
      if (asked) return asked.fieldId !== answeredId;
    }
  }
  /* eslint-enable no-await-in-loop */
  return false;
}

/**
 * Keeps the `detail` handler a login stopped at for want of a link, so the popup can
 * propose vault fields for it while the tab shows this document (ADR 0061), with the
 * judge's pairing of each answer input with one of the item's fields, when this login's
 * judgement of the page made one.
 */
export async function offerDetails(
  rt: Runtime,
  run: Execution,
  handler: DetailHandler,
  index: number,
) {
  const paired = run.paired?.path === handler.path ? run.paired.questions : [];
  const asked = handler.fields
    .filter((field) => !manualDetails.includes(field.detail))
    .map((field) => {
      const pairing =
        field.detail === "secret-answer" && !("parts" in field)
          ? paired.find((entry) => sameLoginTarget(entry.target, field.target))
          : undefined;
      return pairing
        ? {
            ...field,
            paired: { field: pairing.field, question: pairing.question, shown: pairing.shown },
          }
        : field;
    });
  if (!asked.length) return;
  await rt.vars.sessionLoaded;
  rt.detailOffers.set(run.live.document.tabId, {
    document: run.live.document,
    // The handler's path, which the page showed: `run.live.path` may lag a same-document
    // URL change.
    path: handler.path,
    attemptId: run.metadata.id,
    handler: index,
    account: {
      connectionId: run.metadata.account.connectionId,
      itemId: run.metadata.account.itemId,
      origin: run.metadata.account.origin,
    },
    fields: asked,
    target: handler.target,
  });
  await quietly(rt, () => saveSession(rt));
}

/**
 * The saved link a login filled an entered `detail` handler's input from, by handler, for
 * removal once the site refused the value (ADR 0061).
 */
export function filledDetails(
  _rt: Runtime,
  run: Execution,
): { handler: number; detail: SignInDetail; field?: DetailSourceField }[] {
  return run.metadata.handlers.flatMap(
    (entry): { handler: number; detail: SignInDetail; field?: DetailSourceField }[] => {
      const handler = run.recipe.handlers?.[entry.index];
      if (handler?.kind !== "detail" || entry.field === undefined) return [];
      const field = handler.fields[entry.field];
      if (field?.detail !== "secret-answer")
        return field ? [{ handler: entry.index, detail: field.detail }] : [];
      // An answer is refused per question; one whose question is unknown here keeps it.
      const answered = run.answers?.get(entry.index);
      return answered === undefined
        ? []
        : [{ handler: entry.index, detail: field.detail, field: answered }];
    },
  );
}

/**
 * Writes `mutate` to the settings. A link saved waits while another login is in progress,
 * whose policy revision the write would bump (`loginElsewhere`), and is written over the
 * revision it was read at. The removal of refused links does neither: a revision of only
 * that cause leaves every login and offer standing (`CHOICE_ONLY_CAUSES`), and the
 * removal applies to whatever links the settings hold when it is written, so a newer
 * revision does not lose it. Returns whether it wrote.
 */
export async function writeDetailLinks(
  rt: Runtime,
  run: Execution | undefined,
  mutate: (links: DetailLink[]) => DetailLink[],
  cause: "detail-link" | "detail-refused" = "detail-link",
  /** What becomes of the refused values that no login sends again (`refusedDetailValues`). */
  values: (kept: RefusedDetailValue[], catalog: VaultCatalog) => RefusedDetailValue[] = (kept) =>
    kept,
): Promise<"saved" | "unchanged" | "busy" | "failed"> {
  if (!rt.settings.update) return "failed";
  if (cause === "detail-link" && loginElsewhere(rt, run)) return "busy";
  // A login another tab is admitting waits for this write from here, before any await,
  // as for an account choice (see `admit`).
  const { promise: saving, resolve: finish } = Promise.withResolvers<void>();
  rt.savingChoices.add(saving);
  let writing = false;
  try {
    const latest = await rt.settings
      .handle({ version: 1, type: "settings.get" })
      .catch(() => undefined);
    if (!latest?.ok) return "failed";
    const { catalog } = latest;
    const change = (settings: LocalSettings): LocalSettings => {
      const { refusedDetailValues = [], ...rest } = settings;
      const refused = values(refusedDetailValues, catalog);
      return {
        ...rest,
        detailLinks: mutate(settings.detailLinks ?? []),
        ...(refused.length ? { refusedDetailValues: refused } : {}),
      };
    };
    const { settings: before } = latest.snapshot;
    const after = change(before);
    if (
      same(after.detailLinks, before.detailLinks ?? []) &&
      same(after.refusedDetailValues, before.refusedDetailValues)
    )
      return "unchanged";
    writing = true;
    return await rt.settings
      .update(
        cause === "detail-link" ? latest.snapshot.revision : undefined,
        cause,
        (snapshot) => ({ ...snapshot, settings: change(snapshot.settings) }),
      )
      .then(
        () => "saved" as const,
        () => "failed" as const,
      );
  } finally {
    if (writing) rt.vars.remembered += 1;
    rt.savingChoices.delete(saving);
    finish();
  }
}

/**
 * Whether `link` is the login item's link for `detail`; for a secret question's answer,
 * the one for `field`, or any of them without one.
 */
export const sameLink = (
  _rt: Runtime,
  link: DetailLink,
  owner: DetailOwner,
  detail: SignInDetail,
  field?: DetailSourceField,
) =>
  sameDetailOwner(link, owner) &&
  link.detail === detail &&
  (detail !== "secret-answer" ||
    field === undefined ||
    detailSourceFieldKey(link.source.field) === detailSourceFieldKey(field));

/** Whether two of a login item's answer links hold the same confirmed question. */
export const sameQuestion = (_rt: Runtime, link: DetailLink, other: DetailLink) => {
  const key = detailQuestionKey(link);
  return key !== undefined && key === detailQuestionKey(other);
};

/**
 * Refuses the value of the detail that a login sent last, once its page showed again or the
 * login was rejected: its link is removed, so the next login asks again rather than submitting
 * the same value (ADR 0061). The site took a detail sent before another press, as a phone
 * number before the password: that one is not refused (amendment of 2026-12-30). Of a private
 * window nothing is written to the settings, which sync: this browser session alone keeps it.
 */
export async function forgetDetail(
  rt: Runtime,
  run: Execution,
  kept: ReadonlySet<number> = new Set(),
) {
  const last = lastPressed(run.recipe, run.metadata);
  const filled = filledDetails(rt, run).find(({ handler }) => handler === last);
  // Each handler's once, as a login may see another failure after a later handler (ADR 0029).
  if (!filled || kept.has(filled.handler) || run.detailsForgotten?.has(filled.handler)) return;
  const { handler, detail, field } = filled;
  (run.detailsForgotten ??= new Set()).add(handler);
  const { document, incognito } = run.live;
  // A value filled without a link had no saved one: its field is not filled unasked again in
  // this browser session, and the popup offers it.
  const pending = rt.pendingDetails.get(document.tabId) ?? [];
  const proposal = pending.find(
    (entry) => entry.proposed && entry.attemptId === run.metadata.id && entry.handler === handler,
  );
  if (proposal) {
    if (proposal.once) refuseValue(rt, proposal.once, incognito);
    else declineProposal(rt, proposal.link);
    const rest = pending.filter((entry) => entry !== proposal);
    if (rest.length) rt.pendingDetails.set(document.tabId, rest);
    else rt.pendingDetails.delete(document.tabId);
  }
  const snapshot = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  const found = snapshot?.ok ? detailOwner(rt, run.metadata.account, snapshot.catalog) : undefined;
  if (!proposal && snapshot?.ok && found) {
    const { owner, connection } = found;
    // Nor is the field of a refused link, once the link is gone.
    const link = savedDetailLinks(snapshot.snapshot.settings, owner, detail).find((entry) =>
      sameLink(rt, entry, owner, detail, field),
    );
    if (link && isOnceDetail(detail)) refuseLinked(rt, connection, link, incognito);
    else if (link && isPersonalDetail(detail)) declineProposal(rt, link);
    // No login uses a refused link from here, even one the settings still hold while the
    // removal is written, or after a write that failed.
    const key = refusalKey(rt, owner, detail, field);
    if (incognito) keepRefused(rt, key);
    else
      rt.refusedDetails.set(key, { ...owner, detail, ...(field === undefined ? {} : { field }) });
  }
  await quietly(rt, () => saveSession(rt));
  // A field that only this browser session refuses needs no write.
  const inSession = proposal !== undefined && !proposal.once;
  const written =
    found !== undefined &&
    (inSession || (!incognito && ["saved", "unchanged"].includes(await removeRefused(rt, run))));
  reportDetail(rt, document, run.recipe, handler, written ? "detail-forgotten" : "detail-kept");
}

/**
 * Removes the refused links from the owner's settings at once, and adds the refused values
 * that a login sends once (ADR 0061). Ones whose write failed stay refused in memory and are
 * written again when a login ends.
 */
export async function removeRefused(rt: Runtime, run?: Execution) {
  const refused = [...rt.refusedDetails.values()];
  const values = [...rt.refusedValues.values()];
  if (!refused.length && !values.length) return "unchanged" as const;
  const written = await writeDetailLinks(
    rt,
    run,
    (links) =>
      links.filter(
        (link) => !refused.some((entry) => sameLink(rt, link, entry, entry.detail, entry.field)),
      ),
    "detail-refused",
    (kept) => addRefusedDetails(kept, values),
  );
  if (written === "saved" || written === "unchanged") {
    for (const entry of refused)
      rt.refusedDetails.delete(refusalKey(rt, entry, entry.detail, entry.field));
    for (const entry of values) {
      const key = refusedDetailKey(entry);
      // One refused again meanwhile is written by its own removal.
      if (rt.refusedValues.get(key) === entry) rt.refusedValues.delete(key);
    }
  }
  return written;
}

/**
 * After a login is confirmed `authenticated`, saves the links its tab filled from the
 * popup (ADR 0061); after any other ending they are dropped, as an unconfirmed account
 * choice is (ADR 0023).
 */
export async function settleDetails(
  rt: Runtime,
  run: Execution,
  confirmed: boolean,
): Promise<void> {
  const { tabId } = run.live.document;
  await rt.vars.sessionLoaded;
  // The offer ends with its login, also when the person typed the value themselves and
  // the page stays in the same document.
  const offered = rt.detailOffers.get(tabId)?.attemptId === run.metadata.id;
  if (offered) rt.detailOffers.delete(tabId);
  // The values the popup showed for this login's offer go with it.
  for (const slot of rt.shownDetails.keys())
    if (slot.startsWith(`${run.metadata.id} `)) rt.shownDetails.delete(slot);
  const kept = rt.pendingDetails.get(tabId)?.filter((entry) => entry.attemptId === run.metadata.id);
  if (!kept?.length) {
    if (offered) await quietly(rt, () => saveSession(rt));
    return;
  }
  const rest = rt.pendingDetails.get(tabId)!.filter((entry) => entry.attemptId !== run.metadata.id);
  if (rest.length) rt.pendingDetails.set(tabId, rest);
  else rt.pendingDetails.delete(tabId);
  await quietly(rt, () => saveSession(rt));
  if (!confirmed) return;
  // The field of a value sent once is no link: no person chose it.
  const chosen = kept.filter((entry) => !entry.once);
  if (!chosen.length) return;
  // A confirmed question replaces the link that held it, so one page's question never
  // matches two fields.
  const written = await writeDetailLinks(
    rt,
    run,
    (links) => [
      ...links.filter(
        (link) =>
          !chosen.some(
            (entry) =>
              sameLink(rt, link, entry.link, entry.link.detail, entry.link.source.field) ||
              sameQuestion(rt, link, entry.link),
          ),
      ),
      ...chosen.map((entry) => entry.link),
    ],
    "detail-link",
    (values, { connections }) =>
      withoutChosen(
        values,
        connections,
        chosen.map((entry) => entry.link),
      ),
  );
  // A link the owner chose again replaces one refused before, once it is written: until
  // then the settings may still hold the refused one.
  if (written === "saved" || written === "unchanged")
    for (const { link } of chosen) acceptLink(rt, link, link.detail, link.source.field);
  for (const entry of chosen)
    reportDetail(
      rt,
      run.live.document,
      run.recipe,
      entry.handler,
      written === "saved" || written === "unchanged" ? "detail-saved" : "detail-not-saved",
    );
}

/**
 * The vault values a detail's value is made from (`detailFieldIds`), read with `fields` one
 * after another from `itemId`; undefined when any read fails. An expired one is thrown:
 * nothing went to the page yet, so the caller may try the fill again.
 */
export async function readDetail(
  fields: LoginFieldSource,
  login: LoginAccount,
  connection: VaultConnectionMetadata,
  detail: SignInDetail,
  itemId: string,
  fieldId: string,
): Promise<[string, ...string[]] | undefined> {
  const read: string[] = [];
  for (const id of detailFieldIds(detail, fieldId)) {
    let value: string | undefined;
    try {
      // eslint-disable-next-line no-await-in-loop
      value = await fields({ account: { ...login, itemId }, connection, fieldId: id });
    } catch (error) {
      if (error instanceof RemoteReadError && error.expired) {
        read.fill("");
        throw error;
      }
      value = undefined;
    }
    if (value === undefined) {
      read.fill("");
      return undefined;
    }
    read.push(value);
  }
  return read as [string, ...string[]];
}

/**
 * The value an entered `detail` handler's fill types (ADR 0061): read from the linked
 * field and made into what the input asks for, in this worker, so the whole phone number
 * never reaches the page, nor the whole card number except for a `card-number` input.
 * A card code fills only a password or short numeric input; a secret question's answer
 * only while the page still asks its field's question.
 */
export async function detailFill(
  rt: Runtime,
  run: Execution,
  authorized: Authorized,
  stepIndex: number,
): Promise<
  | (Omit<DetailFillValue, "secret"> & { secret?: LoginSecretKind; question?: AskedQuestion })[]
  | "unreadable"
  | "unavailable"
  | "unfit"
> {
  const index = attemptPlan(run.recipe, run.metadata)?.[stepIndex]?.handler;
  const handler = index === undefined ? undefined : run.recipe.handlers?.[index];
  const at = run.metadata.handlers.find((entry) => entry.index === index)?.field;
  const field = handler?.kind === "detail" && at !== undefined ? handler.fields[at] : undefined;
  const found = detailOwner(rt, run.metadata.account, authorized.catalog);
  if (!field || !found || index === undefined || handler?.kind !== "detail") return "unavailable";
  let source: Awaited<ReturnType<typeof detailSource>>;
  let question: Awaited<ReturnType<typeof answerFor>>;
  if (field.detail === "secret-answer") {
    if ("parts" in field) return "unavailable";
    question = await answerFor(
      rt,
      run.live,
      handler.path,
      field.target,
      answerFields(rt, authorized, found),
    );
    if (!current(rt, run)) return "unavailable";
    source = question?.source;
  } else source = await detailSource(rt, run, authorized, found, field.detail);
  if (!source || !current(rt, run)) return "unavailable";
  // An only field that could not be read to choose it is read by now, and gives nothing.
  if (source === "unreadable") return source;
  const { itemId, fieldId } = source;
  // Never a re-prompt item's value before the login holds the master password, which
  // `detailInput` asks for instead of choosing such an input.
  const sourceItem = found.connection.items.find((entry) => entry.id === itemId);
  if (
    sourceItem &&
    waitsForMasterPassword(
      authorized.settings,
      sourceItem,
      found.owner.itemId,
      detailSite(rt, run.metadata.id, found.connection.id, run.live.url),
    )
  )
    return "unavailable";
  const read = await readDetail(
    (request) => readField(rt, run, request, itemId !== run.metadata.account.itemId),
    run.metadata.account,
    authorized.connection,
    field.detail,
    itemId,
    fieldId,
  );
  if (read === undefined) return "unavailable";
  if (question && !("parts" in field)) {
    const value = detailValue(field.detail, field.format, read[0]);
    read.fill("");
    if (value === undefined) return "unreadable";
    if (question.proposed && !(await keepProposed(rt, run, index, found.connection, question.link)))
      return "unavailable";
    // Refused, the answer's link is removed by its question field.
    (run.answers ??= new Map()).set(index, question.link.source.field);
    return [{ value, secret: "answer", question: question.ask }];
  }
  // An answer always goes with its question. A split value is made into all its parts
  // here, right after the read (ADR 0061).
  if (field.detail === "secret-answer") {
    read.fill("");
    return "unavailable";
  }
  // Nor could it be read for this fill's own choice: its value decides here.
  if (
    source.proposed &&
    isPersonalDetail(field.detail) &&
    typeof unlinkedDetail(
      field.detail,
      read[0],
      detailFieldLabel(field.detail, fieldId, sourceItem ?? { fields: [] }),
    ) === "string"
  ) {
    read.fill("");
    return "unreadable";
  }
  const values = detailFieldValues(field, read[0], read[1]);
  read.fill("");
  // A value filled without a link is kept as this tab's link, saved once the login is
  // confirmed as a Fill's is; refused, it is not filled unasked again.
  if (
    Array.isArray(values) &&
    source.proposed &&
    !(await keepProposed(rt, run, index, found.connection, source.proposed))
  ) {
    for (const entry of values) entry.value = "";
    return "unavailable";
  }
  return values ?? "unreadable";
}
