import { vi } from "vitest";
import { keyGeneration } from "../../vault/__fixtures__/recludat";
import type { RecludatCatalog, RecludatClient, RecludatItem } from "../../vault/recludat";
import type { RecludatHost } from "../../vault/recludat-session";

export { keyGeneration };
export const snapshotOf = (index: number) =>
  `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`;

/** One synthetic registered connection. `change` gives it a new data generation. */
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
  const host: RecludatHost = {
    ...account,
    server: "cloud-us",
    keyGeneration,
    scan,
    selection: () => ({ field, usernames, assertion: async () => undefined }),
  };
  return {
    host,
    scan,
    field,
    usernames,
    change(changed: RecludatItem[]) {
      items = changed;
      index += 1;
    },
  };
}
