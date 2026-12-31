import { sessionValue } from "../storage";
import { createPageMoney, PAGE_MONEY_KEY } from "./page-money";
import { createPageReach, PAGE_REACH_KEY } from "./page-reach";

/** What the login runtime keeps of the pages a tab shows after a login (ADR 0035). */
export const pageRecords = () => ({
  pageMoney: createPageMoney(sessionValue(PAGE_MONEY_KEY)),
  pageReach: createPageReach(sessionValue(PAGE_REACH_KEY)),
});
