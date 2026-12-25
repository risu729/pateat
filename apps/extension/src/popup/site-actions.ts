import type { TFunction } from "i18next";
import type { LocalSettings, SignInDetail, SettingsResponse } from "@pateat/contracts";
import type { QueryClient } from "@tanstack/react-query";
import type { Dispatch, SetStateAction } from "react";
import { SETTINGS_QUERY_KEY, type SettingsClient } from "../options/client";
import {
  pickFailure,
  switchRefusal,
  type ChoiceClient,
  type PauseLength,
} from "../login/choice-wire";
import { detailFillFailure, detailName, type DetailClient } from "../login/detail-wire";
import { PAUSE_CHOICES, siteRules } from "./pause";
import type { CodeFillShown, LinkOfferShown } from "../login/code-wait-wire";
import type { useSiteQueries } from "./site-queries";
import type { PopupHost } from "./site-app";
import type { DetailSource } from "./site-details";

type Saved = Extract<SettingsResponse, { ok: true }>;
export type Tone = "progress" | "success" | "error";
export type NoticeText = (translate: TFunction) => string;

type SiteQueries = ReturnType<typeof useSiteQueries>;

/** This render's operations of SiteApp, over its busy and notice state and its queries. */
export function createSiteActions({
  saved,
  busy,
  setReprompting,
  setBusy,
  say,
  client,
  queryClient,
  choice,
  settings,
  tabId,
  choices,
  host,
  inPrivate,
  setNotice,
  refreshPause,
  origin,
  timedPause,
  details,
  pageDetails,
}: {
  saved: SiteQueries["saved"];
  busy: boolean;
  setReprompting: Dispatch<SetStateAction<boolean | undefined>>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  say: (text: NoticeText, tone: Tone) => void;
  client: SettingsClient;
  queryClient: QueryClient;
  choice: SiteQueries["choice"];
  settings: SiteQueries["settings"];
  tabId: SiteQueries["tabId"];
  choices: ChoiceClient;
  host: PopupHost;
  inPrivate: SiteQueries["inPrivate"];
  setNotice: Dispatch<SetStateAction<{ text?: NoticeText; tone: Tone }>>;
  refreshPause: SiteQueries["refreshPause"];
  origin: SiteQueries["origin"];
  timedPause: SiteQueries["timedPause"];
  details: DetailClient;
  pageDetails: SiteQueries["pageDetails"];
}) {
  /** Saves a change to the settings; false when it was not saved. */
  async function change(
    update: (value: LocalSettings) => void,
    done: NoticeText,
  ): Promise<boolean> {
    if (!saved || busy) {
      setReprompting(undefined);
      return false;
    }
    const next = structuredClone(saved.snapshot.settings);
    update(next);
    setBusy(true);
    say((translate) => translate("Saving…"), "progress");
    try {
      const response = await client.saveSettings({
        version: 1,
        type: "settings.save",
        expectedRevision: saved.snapshot.revision,
        settings: next,
      });
      if (response.ok) {
        queryClient.setQueryData<Saved>(SETTINGS_QUERY_KEY, response);
        say(done, "success");
        // A default saved for the site can end a waiting choice; the background clears it.
        if (choice.isEnabled) void choice.refetch();
        return true;
      }
      if (response.error.code === "revision-conflict") {
        await settings.refetch();
        say(
          (translate) =>
            translate(
              "The settings changed elsewhere, so this change was not saved. The popup now shows them.",
            ),
          "error",
        );
      } else
        say(
          (translate) =>
            translate("The change could not be saved. Reopen this popup and try again."),
          "error",
        );
    } catch {
      // The store may still have saved it; reopening shows the saved settings.
      say(
        (translate) =>
          translate(
            "The change may not have been saved. Reopen this popup to see the saved settings.",
          ),
        "error",
      );
    } finally {
      setBusy(false);
      setReprompting(undefined);
    }
    return false;
  }

  async function pick(
    offered: Extract<Awaited<ReturnType<ChoiceClient["get"]>>, { ok: true }>,
    selected: { connectionId: string; itemId: string; name: string },
    asDefault: boolean,
    isDefault: boolean,
  ) {
    if (tabId === undefined || busy) return;
    setBusy(true);
    say((translate) => translate("Starting the login…"), "progress");
    try {
      const response = await choices.pick({
        tabId,
        documentId: offered.documentId,
        connectionId: selected.connectionId,
        itemId: selected.itemId,
        makeDefault: asDefault,
      });
      if (response.ok) {
        say(
          (translate) =>
            asDefault
              ? translate(
                  "Logging in with {{name}}. It becomes the default once the login succeeds.",
                  {
                    name: selected.name,
                  },
                )
              : translate("Logging in with {{name}}.", { name: selected.name }),
          "success",
        );
        // The login runs in the page from here; the popup has nothing left to show.
        host.close();
        return;
      }
      // The saved default stays when its own pick fails, so only another account is said
      // not to have become the default.
      say(
        (translate) =>
          pickFailure(
            response.reason,
            selected.name,
            asDefault && !isDefault,
            translate,
            inPrivate,
          ),
        "error",
      );
      await choice.refetch();
    } catch {
      say(
        (translate) =>
          translate("The login could not be started. Reopen this popup and try again."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  async function switchTo(
    selected: { connectionId: string; itemId: string; name: string },
    asDefault: boolean,
  ) {
    if (tabId === undefined || busy) return;
    setBusy(true);
    say(
      (translate) => translate("Logging out to switch to {{name}}…", { name: selected.name }),
      "progress",
    );
    try {
      const response = await choices.switchTo({
        tabId,
        connectionId: selected.connectionId,
        itemId: selected.itemId,
        makeDefault: asDefault,
      });
      // The page section follows the switch from here.
      if (response.ok) setNotice({ tone: "success" });
      else say((translate) => switchRefusal(response.reason, selected.name, translate), "error");
      await refreshPause();
    } catch {
      say(
        (translate) =>
          translate("The switch could not be started. Reopen this popup and try again."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  /**
   * Allows the tab's site, which the allowed sites leave out (ADR 0077): its registrable
   * site with its subdomains, the site a pause covers, so automatic login runs there again.
   */
  async function allowSite(site: string) {
    if (
      await change(
        (value) => {
          value.allowedSites = [
            ...(value.allowedSites ?? []).filter((rule) => rule.hostname !== site),
            { hostname: site, includeSubdomains: true },
          ];
        },
        (translate) => translate("{{site}} and its subdomains are now allowed sites.", { site }),
      )
    )
      void refreshPause();
  }
  /**
   * Pauses automatic login of the tab's site for `length`, until turned back on with an
   * exclusion rule, or resumes it, also removing the site's own rules (ADR 0062).
   */
  async function setPause(length: PauseLength | "rule" | undefined) {
    if (tabId === undefined || busy || !origin) return;
    const rules = saved && siteRules(saved.snapshot.settings, origin);
    if (length === "rule") {
      if (
        rules &&
        (await change(
          (value) => rules.pause(value),
          (translate) => translate("Automatic login on this site is paused until turned back on."),
        ))
      )
        void refreshPause();
      return;
    }
    // Resume removes the site's own rule first; a pause of a length then ends too.
    if (length === undefined && rules?.rules.length) {
      const removed = await change(
        (value) => rules.resume(value),
        (translate) => translate("Automatic login on this site resumed."),
      );
      if (!removed || timedPause === undefined) {
        void refreshPause();
        return;
      }
    }
    setBusy(true);
    say((translate) => translate(length ? "Pausing…" : "Resuming…"), "progress");
    try {
      const response = await choices.pause(
        tabId,
        length ? { paused: true, length } : { paused: false },
      );
      if (response.ok) {
        const lengthChosen = PAUSE_CHOICES.find((entry) => entry.length === length);
        say(
          (translate) =>
            lengthChosen
              ? lengthChosen.done(translate)
              : translate("Automatic login on this site resumed."),
          "success",
        );
        await refreshPause();
        if (choice.isEnabled) void choice.refetch();
      } else
        say(
          (translate) =>
            translate(
              response.reason === "no-site"
                ? "This tab has no site to pause."
                : "The pause could not be saved. Try again.",
            ),
          "error",
        );
    } catch {
      say(
        (translate) =>
          translate("The pause could not be changed. Reopen this popup and try again."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  async function fillDetail(documentId: string, detail: SignInDetail, source: DetailSource) {
    if (tabId === undefined || busy) return;
    setBusy(true);
    say((translate) => translate("Filling…"), "progress");
    try {
      const response = await details.fill({
        tabId,
        documentId,
        detail,
        connectionId: source.connectionId,
        itemId: source.itemId,
        fieldId: source.fieldId,
      });
      say(
        (translate) =>
          response.ok
            ? translate(
                "Filled. Check it and submit the form; Pateat saves this choice once you are signed in.",
              )
            : detailFillFailure(response.reason, translate),
        response.ok ? "success" : "error",
      );
      await pageDetails.refetch();
    } catch {
      say(
        (translate) => translate("Nothing was filled. Reopen this popup and try again."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  async function removeDetail(detail: SignInDetail) {
    if (tabId === undefined || busy) return;
    setBusy(true);
    say((translate) => translate("Removing…"), "progress");
    try {
      const response = await details.remove(tabId, detail);
      if (response.ok)
        say(
          (translate) =>
            translate("Removed. Pateat no longer fills {{detail}} on this site.", {
              detail: detailName(detail, translate),
            }),
          "success",
        );
      else if (response.reason === "no-link")
        say((translate) => translate("This link was already removed."), "success");
      else
        say(
          (translate) =>
            translate("The link could not be removed. Reopen this popup and try again."),
          "error",
        );
      await pageDetails.refetch();
    } catch {
      say(
        (translate) =>
          translate("The link may not have been removed. Reopen this popup to see the links."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  async function askAgain() {
    if (tabId === undefined || busy) return;
    setBusy(true);
    say((translate) => translate("Opening the master password window…"), "progress");
    try {
      // Answered once the window is done; the popup closes on its own as the window opens.
      const response = await choices.reprompt(tabId);
      if (response.ok) {
        // The window asks from here; the popup would stay over it.
        host.close();
        return;
      }
      say(
        (translate) =>
          response.reason === "unavailable"
            ? translate(
                "The master password window could not open. It opens only for the active tab outside incognito, one window at a time.",
              )
            : response.reason === "closed"
              ? translate("The master password window was closed before the vault item was used.")
              : translate("This page no longer waits for the master password. Reload it."),
        "error",
      );
    } catch {
      say(
        (translate) =>
          translate("The master password window could not open. Reopen this popup and try again."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }
  /**
   * Stops the code the tab's login waits for (ADR 0092): the login leaves the code's page
   * to the person, and the page section shows it once the status is read again.
   */
  async function stopCodeWait() {
    if (tabId === undefined || busy) return;
    setBusy(true);
    try {
      const response = await choices.stopCodeWait(tabId);
      if (response.ok) setNotice({ tone: "success" });
      else
        say((translate) => translate("Pateat no longer waits for a code on this page."), "success");
      await Promise.all(
        ["page-status", "pause-state"].map((query) =>
          queryClient.invalidateQueries({ queryKey: ["popup", query, tabId] }),
        ),
      );
    } catch {
      say((translate) => translate("Pateat could not stop waiting. Try again."), "error");
    } finally {
      setBusy(false);
    }
  }
  /**
   * Opens the sign-in link from another domain that the popup asks about (ADR 0092 amendment
   * of 2026-12-24), and with `always` saves its sender for the site. The press names the
   * offer the popup showed, so the worker opens nothing else, as a link that replaced it.
   */
  async function openLinkOffer({ id, site, sender }: LinkOfferShown, always: boolean) {
    if (tabId === undefined || busy) return;
    setBusy(true);
    say((translate) => translate("Opening the sign-in link…"), "progress");
    try {
      const response = await choices.openLinkOffer({ tabId, offer: id, site, sender, always });
      if (!response.ok)
        say(
          (translate) =>
            translate("This sign-in link can no longer be opened here. Pateat opened nothing."),
          "error",
        );
      else if (always && response.saved !== true)
        say(
          (translate) =>
            translate(
              "Pateat opened the sign-in link but could not save your choice. It will ask again next time.",
            ),
          "error",
        );
      else if (always)
        say(
          (translate) =>
            translate(
              "Pateat opened the sign-in link and will open those from {{sender}} without asking.",
              { sender },
            ),
          "success",
        );
      else say((translate) => translate("Pateat opened the sign-in link."), "success");
      await Promise.all([
        ...["page-status", "pause-state"].map((query) =>
          queryClient.invalidateQueries({ queryKey: ["popup", query, tabId] }),
        ),
        // The worker changed the settings the popup shows and saves from.
        ...(response.ok && response.saved ? [settings.refetch()] : []),
      ]);
    } catch {
      // The worker may still have opened it: the page shows whether it did.
      say(
        (translate) =>
          translate("Pateat could not say whether the sign-in link opened. Check the page."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }
  /**
   * Fills in the code of a page that may move money, or has it filled in once it comes (ADR
   * 0035 amendment of 2026-12-25). The press names the page the popup showed; the person sends
   * the code themselves.
   */
  async function fillCode({ id }: CodeFillShown) {
    if (tabId === undefined || busy) return;
    setBusy(true);
    say((translate) => translate("Filling in the code…"), "progress");
    try {
      const response = await choices.fillCode({ tabId, id });
      if (!response.ok)
        say(
          (translate) => translate("Pateat could not fill in the code. Check the page."),
          "error",
        );
      else if (response.state === "waits")
        say(
          (translate) => translate("Pateat will fill in the code here once it arrives."),
          "success",
        );
      else
        say(
          (translate) =>
            translate("Pateat filled in the code. Check the page, then send it yourself."),
          "success",
        );
      await queryClient.invalidateQueries({ queryKey: ["popup", "page-status", tabId] });
    } catch {
      say((translate) => translate("Pateat could not fill in the code. Check the page."), "error");
    } finally {
      setBusy(false);
    }
  }
  return {
    change,
    pick,
    switchTo,
    allowSite,
    setPause,
    fillDetail,
    removeDetail,
    askAgain,
    stopCodeWait,
    openLinkOffer,
    fillCode,
  };
}
