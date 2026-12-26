import { describe, expect, it, vi } from "vitest";
import {
  createDefaultSettings,
  DUMMY_VAULT_CATALOG,
  type SettingsSnapshot,
  type VaultCatalog,
} from "./settings";
import { createSettingsStore } from "./settings-store";

const get = { version: 1, type: "settings.get" };

describe("a settings store whose catalog takes seconds", () => {
  it("goes on while a slow catalog is read for a get, but not for a save", async () => {
    let stored: unknown;
    const storage = {
      read: async () => stored,
      write: async (snapshot: SettingsSnapshot) => void (stored = snapshot),
    };
    const reads: { revision: number; answer(): void }[] = [];
    const source = ({ revision }: SettingsSnapshot) => {
      const { promise, resolve } = Promise.withResolvers<VaultCatalog>();
      reads.push({ revision, answer: () => resolve(DUMMY_VAULT_CATALOG) });
      return promise;
    };
    const started = (count: number) => vi.waitFor(() => expect(reads).toHaveLength(count));
    const store = createSettingsStore(storage, source, undefined, { slowCatalog: true });
    const first = store.handle(get);
    const second = store.handle(get);
    await started(2);
    expect(await store.read()).toMatchObject({ revision: 0 });
    // A save reads the catalog it checks with in the queue, where only `readStored` passes it.
    const saved = store.handle({
      version: 1,
      type: "settings.save",
      expectedRevision: 0,
      settings: createDefaultSettings(),
    });
    const later = store.handle(get);
    await started(3);
    let passed = false;
    const queued = store.read().then((snapshot) => {
      passed = true;
      return snapshot;
    });
    expect(await store.readStored()).toMatchObject({ revision: 0 });
    expect(passed).toBe(false);
    reads[2]!.answer();
    await started(4);
    reads[3]!.answer();
    expect(await saved).toMatchObject({ ok: true, snapshot: { revision: 1 } });
    expect(await queued).toMatchObject({ revision: 1 });
    // No get answers settings that were replaced while its catalog was read.
    for (const { answer } of reads) answer();
    await started(7);
    for (const { answer } of reads) answer();
    expect(await Promise.all([first, second, later])).toMatchObject([
      { ok: true, snapshot: { revision: 1 } },
      { ok: true, snapshot: { revision: 1 } },
      { ok: true, snapshot: { revision: 1 } },
    ]);
    expect(reads.map(({ revision }) => revision)).toEqual([0, 0, 0, 1, 1, 1, 1]);
  });
});
