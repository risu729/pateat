import { type DetailWait, type Execution } from "./types";
import { current, saveSession } from "./attempt";
import { watchOver } from "./attempt-state";
import { popupDetailFill } from "./detail-popup";
import { detailOwner } from "./detail-source";
import { enterHandler } from "./handlers";
import { askDetailPassword } from "./master-password";
import { drive } from "./run-steps";
import { quietly } from "./session-store";
import type { Runtime } from "./state";

/**
 * Asks for the master password that the only value of the `detail` handler `handler` waits for
 * (owner, 2026-10-23 21:50 UTC), and goes on once the vault took it: the login, which watches
 * the page it left to the person, enters the handler (`enterUnlocked`) in its own loop, so
 * nothing else of the login runs beside it.
 */
export async function goOnOnceUnlocked(
  rt: Runtime,
  run: Execution,
  wait: DetailWait,
  handler: number,
): Promise<void> {
  const { document } = run.live;
  const offer = rt.detailOffers.get(document.tabId);
  const snapshot = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  if (!snapshot?.ok || offer?.attemptId !== run.metadata.id) return;
  const found = detailOwner(rt, offer.account, snapshot.catalog);
  const item = found?.connection.items.find((entry) => entry.id === wait.itemId);
  if (!found || !item || !(await askDetailPassword(rt, offer, found.connection, item))) return;
  run.unlocked = {
    handler,
    offer,
    fill: async () => {
      // The person's own Fill of the page stands.
      if (rt.personFills.has(offer)) return;
      await popupDetailFill(
        rt,
        {
          version: 1,
          type: "login.detail.fill",
          tabId: document.tabId,
          documentId: document.documentId,
          detail: wait.detail,
          connectionId: found.connection.id,
          itemId: wait.itemId,
          fieldId: wait.fieldId,
        },
        { targets: wait.targets, ...(wait.proposed ? { proposed: true } : {}) },
      );
    },
  };
  // A login driven already enters it once that ends (`drive`).
  if (!run.running) await driveUnlocked(rt, run);
}

/**
 * Drives the login that has a handler to enter. One that may not be driven, as its site is held
 * for a login the person started in another tab, only gets the value.
 */
export async function driveUnlocked(rt: Runtime, run: Execution): Promise<void> {
  await drive(rt, run);
  const { unlocked } = run;
  if (!unlocked || run.running) return;
  delete run.unlocked;
  await unlocked.fill();
}

/**
 * Enters the `detail` handler whose master password the vault took (`goOnOnceUnlocked`), as a
 * login that held it would have at once: it fills, presses, and takes back a link whose value
 * the site refuses (ADR 0061 amendment of 2027-01-01). A login that may not enter it, as one
 * whose watch ended while the window asked, only gets the value filled, and the button is the
 * person's. Nothing is done once the person pressed the popup's Fill for the page.
 */
export async function enterUnlocked(rt: Runtime, run: Execution): Promise<void> {
  const { unlocked } = run;
  if (!unlocked) return;
  delete run.unlocked;
  const { handler, offer } = unlocked;
  const { metadata, live, recipe } = run;
  const { tabId } = live.document;
  if (rt.detailOffers.get(tabId) !== offer || rt.personFills.has(offer)) return;
  const path = recipe.handlers?.[handler]?.path;
  if (
    path !== undefined &&
    metadata.state === "watching" &&
    !watchOver(metadata, Date.now()) &&
    metadata.fillOnly !== true &&
    metadata.signInFill !== true &&
    live.document.frameId === 0 &&
    live.document.origin === recipe.origin
  ) {
    // Withdrawn first, so the popup fills nothing beside the login.
    rt.detailOffers.delete(tabId);
    const entered = () => run.metadata.handlers.some((entry) => entry.index === handler);
    let handled: boolean | "held";
    try {
      handled = await enterHandler(rt, run, path, undefined, handler);
    } finally {
      // The page is still the person's, and the popup offers its details again.
      if (current(rt, run) && !entered() && !rt.detailOffers.has(tabId))
        rt.detailOffers.set(tabId, offer);
    }
    if (!current(rt, run)) return;
    if (entered()) await quietly(rt, () => saveSession(rt));
    if (handled) return;
  }
  // Not awaited: it only fills, and the login goes on watching meanwhile.
  void unlocked.fill().catch(() => undefined);
}
