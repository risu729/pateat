import type {
  PageRead,
  ReverificationDecision,
  ReverificationPage,
} from "../../passkeys/runtime-shared";
import { browser } from "wxt/browser";
import { observedPath } from "../../observation/path";
import { tabWorksOnLogin } from "./confirm-code-account";
import { hasConfirmAuthentication } from "./confirm-state";
import { recordFor } from "./hold";
import { comparable } from "./passkey-named";
import { pressedPasskeyPage } from "./passkey-page";
import { pauseOf } from "./pause";
import type { Runtime } from "./state";

/**
 * Decides a passkey request that names its credentials after the tab's login (ADR 0035
 * amendment of 2026-12-30): answered with the item of that login right after a press on the
 * page, which may be Pateat's own (`pressedPasskeyPage`), or handed on with why. It is not
 * answered without a press (`confirm-fill`), while no confirmed login of the tab is known or
 * another account's is on its way (`confirm-account`), on a paused site (`paused`), on a page
 * that may move money (`confirm-money`), nor on the page after one (`confirm-money-before`) or
 * after one that is not known (`confirm-page-unknown`). After Pateat's own press a page
 * before does not count once a link on it was followed (amendment of 2027-01-02). The page's
 * kind and its press come from the bridge's isolated world, never from the page's own words.
 */
export async function decideReverification(
  rt: Runtime,
  { tabId, origin, documentId, incognito, userActivation, page }: ReverificationPage,
): Promise<ReverificationDecision> {
  const own = pressedPasskeyPage(rt, tabId, documentId, page && observedPath(page.path));
  if (!userActivation && !own) return { reason: "confirm-fill" };
  await rt.vars.loaded;
  await rt.vars.sessionLoaded;
  await rt.confirmFill.loaded;
  const login = () => {
    const record = recordFor(rt, tabId, origin);
    return record &&
      hasConfirmAuthentication(rt, record) &&
      !tabWorksOnLogin(rt, tabId, origin, incognito)
      ? record
      : undefined;
  };
  const proven = login();
  if (!proven) return { reason: "confirm-account" };
  // As for any request the person makes, automatic login being off in private windows is no pause.
  if (await pauseOf(rt, { url: origin, incognito }, { private: false }))
    return { reason: "paused" };
  const { pageMoney } = rt.options;
  if (!page || !pageMoney) return { reason: "confirm-page-unknown" };
  const path = observedPath(page.path);
  const money = async () => {
    const around = await pageMoney.around(tabId, { documentId, path }, page.signs, own);
    return around === "here"
      ? "confirm-money"
      : around === "before"
        ? "confirm-money-before"
        : around === "unknown"
          ? "confirm-page-unknown"
          : undefined;
  };
  const moves = await money();
  if (moves) return { reason: moves };
  const { connectionId, itemId } = proven.account;
  return {
    item: { connectionId, itemId },
    async still() {
      const tab = await browser.tabs.get(tabId).catch(() => undefined);
      const url = tab?.url === undefined ? null : URL.parse(tab.url);
      return (
        url?.origin === origin &&
        comparable(observedPath(url.pathname)) === comparable(path) &&
        (await money()) === undefined &&
        login()?.id === proven.id
      );
    },
  };
}

/**
 * Whether a request answered as the tab's login, while its result is not confirmed or as the
 * second factor right after (`secondFactorAfterCompletion`), comes from a page that may move
 * money, after a press on a page since that login's last step (`PageMoney.leftLogin`, ADR
 * 0035 amendment of 2026-12-30). The person can leave the signed-in page for a transfer before
 * the login's result is read. A login whose pages did not say what they show is answered as
 * ever.
 */
export async function leftLogin(
  rt: Runtime,
  tabId: number,
  origin: string,
  documentId: string,
  { path, signs }: PageRead,
): Promise<boolean> {
  await rt.vars.loaded;
  const record = recordFor(rt, tabId, origin);
  if (!record || !rt.options.pageMoney) return false;
  const page = { documentId, path: observedPath(path) };
  return rt.options.pageMoney.leftLogin(tabId, record.id, page, signs);
}
