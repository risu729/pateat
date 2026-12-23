import { sessionValue } from "../storage";
import type { ServiceStorage } from "./runtime";

// Lustret's managed browser reaches the service through the browser's own host, like the
// vault (ADR 0093). That host knows the owner, so nothing here is a credential.
const HOST = "https://pateat.invalid";

/** The service's one device for managed browsers. The host sends neither value on. */
const DEVICE = {
  version: 1,
  kind: "connected",
  origin: HOST,
  label: "Lustret",
  deviceId: "00000000-0000-4000-8000-000000000000",
  credential: `pateat_device_${"0".repeat(43)}`,
} as const;

/**
 * The device record of a build that is always connected. Only the outcomes of syncs are
 * stored, for this browser session: each browser start waits for the owner's current settings
 * (ADR 0023) and asks again after a revocation.
 */
export function createManagedServiceStorage(
  session = sessionValue("session:pateat.managed-service.v1"),
): ServiceStorage {
  return {
    read: async () => (await session.getValue()) ?? DEVICE,
    write: (record) => session.setValue(record),
    clear: () => session.setValue(null),
  };
}

/**
 * Sends a service request to the browser's host. Chrome leaves the origin that the host
 * checks out of a `GET`, so every request is a `POST` that names its method in a header.
 */
export function createManagedFetch(
  send: typeof fetch = globalThis.fetch.bind(globalThis),
): typeof fetch {
  return async (input, init) => {
    const { origin, pathname, search } = new URL(String(input));
    if (origin !== HOST) throw new Error("unavailable");
    const type = new Headers(init?.headers).get("Content-Type");
    const response = await send(`http://pateat.invalid${pathname}${search}`, {
      ...init,
      method: "POST",
      headers: {
        "Pateat-Method": init?.method ?? "GET",
        ...(type === null ? {} : { "Content-Type": type }),
      },
    });
    // The caller compares the answer's address with the one it asked. A status without a body
    // takes none here, though Chrome gives it an empty one.
    const empty = [204, 205, 304].includes(response.status);
    return new Response(empty ? null : response.body, response);
  };
}
