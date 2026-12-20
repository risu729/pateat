import { createClient, initSync, type Exchange } from "@risu729/recludat-client";
import { createRecludatBackend } from "./recludat";

type ManagedOptions = Omit<Parameters<typeof createRecludatBackend>[0], "client"> & {
  /** Compiled from the managed build's pinned @risu729/recludat-client/wasm asset. */
  module: WebAssembly.Module;
  /** The trusted host authenticates this one account and enforces revocation on every exchange. */
  exchange: Exchange;
};

/** Managed entry point only. The installed extension never imports this module. */
export function createManagedRecludatBackend({ module, exchange, ...options }: ManagedOptions) {
  const { connectionId, userId } = options;
  initSync({ module });
  const client = createClient({ connectionId, userId, exchange });
  return createRecludatBackend({ ...options, client });
}
