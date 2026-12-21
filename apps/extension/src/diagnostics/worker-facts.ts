import { BITWARDEN_READ_PROTOCOL } from "@risu729/recludat-provider";
import { browser } from "wxt/browser";
import type { DiagnosticsDependencies } from "./status";

/**
 * The diagnostics that the worker reads from the build and the browser alone (ADR 0019):
 * the build, the platform, the granted permissions and site access, and the network.
 */
export function workerDiagnosticsFacts(): Pick<
  DiagnosticsDependencies,
  | "build"
  | "platform"
  | "permissions"
  | "declaredOrigins"
  | "hasAllSiteAccess"
  | "hasSiteAccess"
  | "fetch"
> {
  const declaredOrigins = browser.runtime.getManifest().host_permissions ?? [];
  return {
    build: {
      version: browser.runtime.getManifest().version,
      revision: PATEAT_BUILD_REVISION,
      mode: import.meta.env.MODE,
      bitwardenSdk: PATEAT_BITWARDEN_SDK_VERSION,
      bitwardenProtocol: `client ${BITWARDEN_READ_PROTOCOL.clientVersion}, Device-Type ${BITWARDEN_READ_PROTOCOL.deviceType}`,
    },
    platform: async () => {
      const { os, arch } = await browser.runtime.getPlatformInfo();
      return { os, arch };
    },
    permissions: () => browser.permissions.getAll(),
    declaredOrigins,
    // The probe build declares loopback HTTP only.
    hasAllSiteAccess: () => browser.permissions.contains({ origins: declaredOrigins }),
    hasSiteAccess: (origin) =>
      browser.permissions.contains({ origins: [`https://${new URL(origin).hostname}/*`] }),
    fetch: (input, init) => fetch(input, init),
  };
}
