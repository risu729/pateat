import * as v from "valibot";
import type { VaultConnectionMetadata } from "@pateat/contracts";
import { trustedRecord } from "../../storage";

/**
 * The passwords a site showed a failure for, of items that also sign in with SSO (ADR 0085
 * amendment of 2026-12-25): Pateat does not submit one by itself again until its item
 * changes or the person picks it in the popup. Local to the device and bounded; it names
 * items by ID and holds no username or password.
 */
export const REFUSED_PASSWORDS_KEY = "pateat.login.refused-passwords.v1";
const MAX = 200;
const id = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const entrySchema = v.strictObject({
  origin: v.string(),
  connectionId: id,
  itemId: id,
  /** The item's revision then, when its provider gives one. */
  revisionDate: v.optional(v.string()),
});
export type RefusedPassword = v.InferOutput<typeof entrySchema>;
type Account = Pick<RefusedPassword, "origin" | "connectionId" | "itemId">;

/** The revision of a connection's item, when its provider gives one. */
export function itemRevision(
  connection: Pick<VaultConnectionMetadata, "items"> | undefined,
  itemId: string,
): Pick<RefusedPassword, "revisionDate"> {
  const revisionDate = connection?.items.find((entry) => entry.id === itemId)?.revisionDate;
  return revisionDate === undefined ? {} : { revisionDate };
}

const record = trustedRecord<RefusedPassword[]>(REFUSED_PASSWORDS_KEY);
let queue: Promise<unknown> = Promise.resolve();

async function read(): Promise<RefusedPassword[]> {
  const parsed = v.safeParse(v.array(entrySchema), await record.read());
  return parsed.success ? parsed.output : [];
}
const same = (entry: Account, account: Account) =>
  entry.origin === account.origin &&
  entry.connectionId === account.connectionId &&
  entry.itemId === account.itemId;

async function change(
  before: Promise<unknown>,
  edit: (entries: RefusedPassword[]) => RefusedPassword[],
): Promise<void> {
  await before;
  const entries = await read();
  const changed = edit(entries);
  if (changed.length !== entries.length || changed.some((entry) => !entries.includes(entry)))
    await record.write(changed.slice(-MAX));
}
/** Changes the record after every earlier change, also after one that failed. */
function queued(edit: (entries: RefusedPassword[]) => RefusedPassword[]): Promise<void> {
  const done = change(queue, edit);
  queue = done.catch(() => undefined);
  return done;
}

/** Records that the site refused the password of this revision of the item. */
export const noteRefusedPassword = (refused: RefusedPassword): Promise<void> =>
  queued((entries) => [...entries.filter((entry) => !same(entry, refused)), refused]);

/** Forgets the item's refusal on the origin; answers what it forgot. */
export async function forgetRefusedPassword(account: Account): Promise<RefusedPassword[]> {
  let forgot: RefusedPassword[] = [];
  await queued((entries) => {
    forgot = entries.filter((entry) => same(entry, account));
    return entries.filter((entry) => !same(entry, account));
  });
  return forgot;
}

/** Whether the site refused the password of this same revision of the item. */
export async function passwordRefused(account: RefusedPassword): Promise<boolean> {
  await queue;
  return (await read().catch(() => [])).some(
    (entry) => same(entry, account) && entry.revisionDate === account.revisionDate,
  );
}
