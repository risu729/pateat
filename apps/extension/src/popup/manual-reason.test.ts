import { describe, expect, it } from "vitest";
import { i18n } from "../i18n";
import { manualReason } from "./manual-login";

describe("manualReason", () => {
  it("names the other tab as what holds the site, and how to let go of it", () => {
    expect(manualReason("origin-busy", i18n.getFixedT("en"))).toBe(
      "A login in another tab still holds this site. Finish it there or close that tab, then try again.",
    );
    expect(manualReason("origin-busy", i18n.getFixedT("ja"))).toBe(
      "別のタブのログインがこのサイトで続いています。そのタブで完了するか、そのタブを閉じてから、もう一度お試しください。",
    );
    expect(manualReason("login-running", i18n.getFixedT("en"))).toBe(
      "Another login is still running. Finish or stop it, then try again.",
    );
  });
});
