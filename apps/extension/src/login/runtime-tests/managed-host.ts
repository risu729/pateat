import { vi } from "vitest";
import { keyGeneration } from "../../vault/__fixtures__/recludat";
import type { RecludatCatalog, RecludatClient, RecludatItem } from "../../vault/recludat";
import type { RecludatHost } from "../../vault/recludat-session";

export { keyGeneration };
export const snapshotOf = (index: number) =>
  `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`;

/**
 * One synthetic registered connection. `change` gives it a new data generation. As Recludat's
 * exchange does, it reads the vault for each value and gives none to a request that names
 * another generation than the current one, whatever a test has `field` or `usernames` answer.
 */
export function registered(
  account: { connectionId: string; userId: string },
  first: RecludatItem[],
) {
  let items = first;
  let index = 1;
  const revision = () => ({
    keyGeneration,
    snapshotId: snapshotOf(index),
    content: String(index).repeat(64),
  });
  const scan = vi.fn<RecludatHost["scan"]>(async (previous) =>
    previous?.snapshotId === snapshotOf(index)
      ? { kind: "unchanged", revision: revision() }
      : {
          kind: "catalog",
          revision: revision(),
          catalog: {
            ...account,
            keyGeneration,
            snapshotId: snapshotOf(index),
            items: structuredClone(items),
            uriContext: { defaultMatch: 0, equivalentDomains: [] },
          } satisfies RecludatCatalog,
        },
  );
  const field = vi.fn<RecludatClient["field"]>(async (_snapshot, _id, slot) => ({
    kind: "text",
    value: `synthetic ${account.connectionId} ${slot}`,
  }));
  const usernames = vi.fn<RecludatClient["usernames"]>(async (_snapshot, ids) =>
    ids.map((id) => ({ kind: "text", value: `synthetic ${account.connectionId} ${id}` })),
  );
  /** What was given out, by the generation it was read from. */
  const released: { snapshotId: string; slot: string }[] = [];
  /** Usernames are read between two checks, a field after one. */
  const exchange = async <T>(
    { snapshotId }: { snapshotId: string },
    slot: string,
    read: () => Promise<T>,
    twice = false,
  ) => {
    const unchanged = () => snapshotId === snapshotOf(index);
    const before = unchanged();
    // The mock is called even so, for the tests that count requests.
    const answer = await read();
    if (!before || (twice && !unchanged())) throw new Error("vault changed");
    released.push({ snapshotId, slot });
    return answer;
  };
  const host: RecludatHost = {
    ...account,
    server: "cloud-us",
    keyGeneration,
    scan,
    selection: () => ({
      field: (snapshot, id, slot, ...rest) =>
        exchange(snapshot, slot, () => field(snapshot, id, slot, ...rest)),
      usernames: (snapshot, ...rest) =>
        exchange(snapshot, "login.username", () => usernames(snapshot, ...rest), true),
      assertion: async () => undefined,
    }),
  };
  return {
    host,
    scan,
    field,
    usernames,
    released,
    change(changed: RecludatItem[]) {
      items = changed;
      index += 1;
    },
  };
}
