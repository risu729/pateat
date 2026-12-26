import { chromium, expect, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const probeDirectory = resolve(repository, "apps/extension/.output/chrome-mv3-probe");

async function withinRestartBudget<T>(pending: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Synthetic worker restart timed out")), 5000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function withStoppedLoginWorker(
  context: BrowserContext,
  worker: Worker,
  controller: Page,
  run: (expectRestarted: () => Promise<void>) => Promise<void>,
): Promise<void> {
  const incarnation = await withinRestartBudget(
    worker.evaluate(() => {
      const state = globalThis as unknown as { pateatSyntheticWorkerIncarnation?: string };
      state.pateatSyntheticWorkerIncarnation = crypto.randomUUID();
      return state.pateatSyntheticWorkerIncarnation;
    }),
  );
  const debuggerSession = await context.newCDPSession(controller);
  let versionId: string | undefined;
  let stopRequested = false;
  let stopped = false;
  let restarted = false;
  const observeVersion = (event: {
    versions: { versionId: string; scriptURL: string; runningStatus: string }[];
  }) => {
    for (const version of event.versions) {
      if (version.scriptURL !== worker.url()) continue;
      if (!versionId && version.runningStatus === "running") versionId = version.versionId;
      if (version.versionId !== versionId || !stopRequested) continue;
      if (version.runningStatus === "stopped") stopped = true;
      if (stopped && version.runningStatus === "running") restarted = true;
    }
  };
  debuggerSession.on("ServiceWorker.workerVersionUpdated", observeVersion);
  try {
    await debuggerSession.send("ServiceWorker.enable");
    await expect.poll(() => versionId).toBeDefined();
    // MV3 idle suspension preserves the CDP target and Playwright Worker object.
    // Observe the exact version's stopped -> running events, including rapid restarts.
    stopRequested = true;
    await debuggerSession.send("ServiceWorker.stopWorker", { versionId: versionId! });
    await expect.poll(() => stopped).toBe(true);
    await run(async () => {
      await expect.poll(() => restarted).toBe(true);
      // Playwright 1.64 rebinds this handle to the new execution context.
      // A fresh nonce proves that execution globals were discarded despite target reuse.
      const evidence = await withinRestartBudget(
        worker.evaluate(() => {
          const state = globalThis as unknown as { pateatSyntheticWorkerIncarnation?: string };
          const previous = state.pateatSyntheticWorkerIncarnation;
          state.pateatSyntheticWorkerIncarnation = crypto.randomUUID();
          return { previous, current: state.pateatSyntheticWorkerIncarnation };
        }),
      );
      expect(evidence.previous).toBeUndefined();
      expect(evidence.current).not.toBe(incarnation);
    });
  } finally {
    debuggerSession.off("ServiceWorker.workerVersionUpdated", observeVersion);
    await debuggerSession.detach();
  }
}

interface LoginExtensionOptions {
  args?: string[];
  /** Keeps Chrome's pop-up blocker on, which Playwright turns off. */
  popupBlocker?: true;
  /**
   * Optional permissions the person granted before and gave back: Chrome then grants a
   * request from a click without its prompt, which no test can answer.
   */
  grantedBefore?: string[];
}

/** Records `permissions` as granted before in a closed profile's extension preferences. */
async function grantBefore(profile: string, extensionId: string, permissions: string[]) {
  const file = resolve(profile, "Default/Preferences");
  const preferences = JSON.parse(await readFile(file, "utf8")) as {
    extensions: { settings: Record<string, Record<string, { api?: string[] } | undefined>> };
  };
  const extension = preferences.extensions.settings[extensionId]!;
  for (const key of ["granted_permissions", "runtime_granted_permissions"]) {
    const granted = (extension[key] ??= {});
    granted.api = [...(granted.api ?? []), ...permissions];
  }
  await writeFile(file, JSON.stringify(preferences));
}

export async function withLoginExtension(
  run: (context: BrowserContext, worker: Worker, extensionId: string) => Promise<void>,
  options: LoginExtensionOptions = {},
): Promise<void> {
  const profile = await mkdtemp(resolve(tmpdir(), "pateat-login-test-"));
  let context: BrowserContext | undefined;
  const launch = async () => {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      ...(options.popupBlocker ? { ignoreDefaultArgs: ["--disable-popup-blocking"] } : {}),
      args: [
        `--disable-extensions-except=${probeDirectory}`,
        `--load-extension=${probeDirectory}`,
        ...(options.args ?? []),
      ],
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    return { context, worker, extensionId: new URL(worker.url()).hostname };
  };
  try {
    let launched = await launch();
    if (options.grantedBefore) {
      await launched.context.close();
      await grantBefore(profile, launched.extensionId, options.grantedBefore);
      launched = await launch();
    }
    await run(launched.context, launched.worker, launched.extensionId);
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

/** The fields of the local log's `event` entries, read from the worker's IndexedDB. */
export async function logs(worker: Worker, event: string): Promise<Record<string, unknown>[]> {
  return worker.evaluate(
    (name) =>
      new Promise<Record<string, unknown>[]>((done, fail) => {
        const open = indexedDB.open("pateat.diagnostics.v1");
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction("entries").objectStore("entries").getAll();
          all.onerror = () => fail(all.error);
          all.onsuccess = () =>
            done(
              (all.result as { event: string; fields: Record<string, unknown> }[])
                .filter((entry) => entry.event === name)
                .map((entry) => entry.fields),
            );
        };
      }),
    event,
  );
}
