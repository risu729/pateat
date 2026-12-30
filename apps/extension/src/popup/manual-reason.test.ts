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

  it("tells to correct a saved username that is too long for the page's field", () => {
    expect(manualReason("username-too-long", i18n.getFixedT("en"))).toBe(
      "The saved username is too long for this page's field. Correct it in the vault, sync, then reload the page.",
    );
    expect(manualReason("username-too-long", i18n.getFixedT("ja"))).toContain("再読み込み");
  });

  it("says that the page is a registration page", () => {
    expect(manualReason("registration-page", i18n.getFixedT("en"))).toBe(
      "This looks like a registration page, so Pateat fills in nothing here. Open the site's sign-in page to log in.",
    );
    expect(manualReason("registration-page", i18n.getFixedT("ja"))).toContain("新規登録ページ");
    expect(manualReason("registration-filled", i18n.getFixedT("en"))).toBe(
      "This looks like a registration page, where Pateat already filled in the saved password. Open the site's sign-in page to log in.",
    );
    expect(manualReason("registration-filled", i18n.getFixedT("ja"))).toContain("入力済み");
  });
});
