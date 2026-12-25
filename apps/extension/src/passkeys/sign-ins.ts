import * as v from "valibot";

/** One `storage.session` item: WXT's, or a fake in tests. */
export interface SessionItem {
  getValue(): Promise<unknown>;
  setValue(value: unknown): Promise<void>;
}

/** Session storage outlives a worker restart, and ends with the browser session. */
export const SIGN_INS_KEY = "session:pateat.passkey-sign-ins.v1";
const MAX_TABS = 64;
const MAX_RECORDS = 4;

const recordSchema = v.strictObject({
  origin: v.pipe(v.string(), v.minLength(1), v.maxLength(2048)),
  rpId: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(253))),
  at: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /** Pateat only sent a credential there; whether it signed in is not known yet. */
  sent: v.optional(v.literal(true)),
});
const storedSchema = v.pipe(
  v.array(
    v.strictObject({
      tabId: v.pipe(v.number(), v.integer(), v.minValue(0)),
      records: v.pipe(v.array(recordSchema), v.maxLength(MAX_RECORDS)),
    }),
  ),
  v.maxLength(MAX_TABS),
);

/**
 * Where and when Pateat signed a tab in, or sent a credential to do so: a login's origin, or a
 * passkey's origin and RP ID.
 */
export type SignInRecord = v.InferOutput<typeof recordSchema>;

/** Pateat's own sign-ins per tab, which a site's passkey registration may follow (ADR 0007). */
export interface SignIns {
  /**
   * Records a sign-in, or a credential sent for one (`sent`), now, in place of the tab's
   * earlier record of that origin and RP ID; a storage failure only loses it.
   */
  add(
    tabId: number,
    record: { readonly origin: string; readonly rpId?: string; readonly sent?: true },
  ): Promise<void>;
  /** The tab's latest sign-ins, oldest first; none when storage failed. */
  list(tabId: number): Promise<readonly SignInRecord[]>;
  /** Moves a tab's records to the new ID Chrome gave the tab when it replaced it. */
  replaced(added: number, removed: number): Promise<void>;
}

/**
 * Remembers, per tab, where Pateat last signed in: a login that sent a credential or reached
 * signed in on any route, and each passkey assertion it returned. A closed tab is forgotten,
 * and only the latest few tabs and records are kept.
 */
export function createSignIns(
  storage: SessionItem,
  onTabRemoved: (listener: (tabId: number) => void) => void,
  now: () => number = Date.now,
): SignIns {
  // In the order they last signed in, so the oldest tab goes first.
  const tabs = new Map<number, readonly SignInRecord[]>();
  // Every change happens after this load; storage failures only lose the records.
  const load = async () => {
    const stored = await storage.getValue().catch(() => undefined);
    const parsed = v.safeParse(storedSchema, stored ?? []);
    if (parsed.success) for (const entry of parsed.output) tabs.set(entry.tabId, entry.records);
  };
  const loaded = load();
  let queue: Promise<void> = Promise.resolve();
  const save = () => {
    const entries = [...tabs].map(([tabId, records]) => ({ tabId, records }));
    queue = queue.then(
      () => storage.setValue(entries).catch(() => undefined),
      () => undefined,
    );
    return queue;
  };
  onTabRemoved((tabId) => {
    const forget = async () => {
      await loaded;
      if (tabs.delete(tabId)) await save();
    };
    void forget();
  });
  return {
    async add(tabId, { origin, rpId, sent }) {
      await loaded;
      const record: SignInRecord = {
        origin,
        ...(rpId === undefined ? {} : { rpId }),
        at: now(),
        ...(sent ? { sent } : {}),
      };
      if (!v.is(recordSchema, record)) return;
      const records = [
        ...(tabs.get(tabId) ?? []).filter(
          (entry) => entry.origin !== origin || entry.rpId !== rpId,
        ),
        record,
      ];
      tabs.delete(tabId);
      tabs.set(tabId, records.slice(-MAX_RECORDS));
      for (const oldest of tabs.keys()) {
        if (tabs.size <= MAX_TABS) break;
        tabs.delete(oldest);
      }
      await save();
    },
    async list(tabId) {
      await loaded;
      return tabs.get(tabId) ?? [];
    },
    async replaced(added, removed) {
      await loaded;
      if (!tabs.has(removed)) return;
      // In place, so the tab keeps its turn among the oldest.
      const moved = [...tabs].map(
        ([tabId, entry]) => [tabId === removed ? added : tabId, entry] as const,
      );
      tabs.clear();
      for (const [tabId, entry] of moved) tabs.set(tabId, entry);
      await save();
    },
  };
}
