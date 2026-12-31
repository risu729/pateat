import * as v from "valibot";
import {
  customFieldReference,
  detailKey,
  detailLinkSchema,
  detailSourceFieldKey,
  type DetailLink,
  type LoginAccount,
  type SignInDetail,
  type VaultCatalog,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import {
  detailCandidates,
  detailFieldIds,
  givingFields,
  isPersonalDetail,
  linkedField,
  MAX_DETAIL_CANDIDATES,
  savedDetailLink,
  type DetailCandidate,
  type DetailOwner,
} from "../details";
import { RemoteReadError, type LoginFieldRequest, type LoginFieldSource } from "../vault";
import { current } from "./attempt";
import { refusedOnce } from "./detail-once";
import { readField } from "./field-read";
import { detailSite } from "./master-password";
import type { Runtime } from "./state";
import type { Authorized, DetailSourceField, Execution } from "./types";

// Which vault field gives the detail that a page asks for (ADR 0061), and which one the site or
// the person refused: for a login's `detail` handler, the popup and a page after the login.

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

/** A refused proposal of the login item's `detail` from one field (`refusedProposals`). */
export const proposalKey = (_rt: Runtime, link: DetailLink) =>
  JSON.stringify([
    detailKey(link, link.detail),
    link.source.itemId,
    detailSourceFieldKey(link.source.field),
  ]);

/** Whether the site or the person refused the value of `link`'s field, which no one confirmed. */
const proposalRefused = (
  rt: Runtime,
  settings: Authorized["settings"],
  connection: VaultConnectionMetadata,
  link: DetailLink,
): boolean =>
  rt.refusedProposals.has(proposalKey(rt, link)) || refusedOnce(rt, settings, connection, link);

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
 * Who fills a personal detail, and how its fields are read: a running login (`loginReader`),
 * or a page after one that asks only for the birth date (ADR 0035 amendment of 2026-12-31).
 */
export type DetailReader = {
  account: LoginAccount;
  /** Whether the login holds the master password of the connection's vault account. */
  verified: (connectionId: string) => boolean;
  /** Whether the work the value is for still stands. */
  current: () => boolean;
  /** Reads one field; `other` for one of another item than the login's. */
  read: (request: LoginFieldRequest, other: boolean) => Promise<string | undefined>;
  /** Keeps which fields give a detail, by the candidates and the vault, never a value. */
  giving?: Map<string, DetailCandidate[]>;
};

/** The reader of a running login. */
export const loginReader = (rt: Runtime, run: Execution): DetailReader => ({
  account: run.metadata.account,
  verified: (connectionId) => detailSite(rt, run.metadata.id, connectionId, run.live.url).verified,
  current: () => current(rt, run),
  read: (request, other) => readField(rt, run, request, other),
  giving: (run.givingFields ??= new Map()),
});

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
  reader: DetailReader,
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
  const refused = (source: { itemId: string; fieldId: string }) => {
    const link = proposedLink(rt, connection, owner, detail, source);
    return link !== undefined && proposalRefused(rt, settings, connection, link);
  };
  const ids = candidates.map((entry) => [entry.itemId, entry.fieldId, refused(entry)]);
  const key = JSON.stringify([detail, connection.snapshotId, ids]);
  const known = reader.giving?.get(key);
  if (known) return known;
  const verified = reader.verified(connection.id);
  const reprompted = new Set(
    connection.items.flatMap(({ id, reprompt }) =>
      reprompt && !verified && id !== owner.itemId ? [id] : [],
    ),
  );
  // What the login item's own field gives is used whatever another item holds.
  const own = candidates[0]!.itemId === owner.itemId;
  if (!own && candidates.some(({ itemId }) => reprompted.has(itemId)))
    return candidates.length === 1 ? candidates : undefined;
  let unread = false;
  const giving = await givingFields(
    detail,
    candidates,
    async ({ itemId, fieldId }) => {
      const read =
        reader.current() && !reprompted.has(itemId)
          ? await readDetail(
              (request) => reader.read(request, itemId !== owner.itemId),
              reader.account,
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
    refused,
  );
  if (unread) return giving.length ? giving : undefined;
  reader.giving?.set(key, giving);
  return giving;
}

/**
 * The field a login fills `detail` from (ADR 0061): its saved link's, unless the site
 * refused it; else, for a birth date or phone number without a link the device may read,
 * the first field that gives it, while no other gives another value (`readGivingFields`,
 * owner 2026-11-21 10:12 UTC), or that the login item's own field gives, whatever another does
 * (amendment of 2026-12-31), with the link it makes, unless the site refused that value in
 * this browser session. `unreadable` when the fields were read and allow no fill.
 */
export async function detailSource(
  rt: Runtime,
  reader: DetailReader,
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
  const fields = await readGivingFields(rt, reader, authorized, found, detail);
  if (!fields) return undefined;
  if (!fields.length) return "unreadable";
  const giving = fields.flatMap(({ itemId, fieldId }) => {
    const proposed = proposedLink(rt, connection, owner, detail, { itemId, fieldId });
    return proposed ? [{ itemId, fieldId, proposed }] : [];
  });
  // Fields that give the same value are refused together.
  return giving.some(({ proposed }) =>
    proposalRefused(rt, authorized.settings, connection, proposed),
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
