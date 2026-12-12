import {
  deviceLabelSchema,
  pagePermissionDocument,
  VISIBLE_LABEL_CHARACTER,
  normalizeServiceOrigin,
  profileNameSchema,
  type ServiceErrorCode,
  type ServiceResponse,
  type ServiceState,
} from "@pateat/contracts";
import { useTranslation } from "react-i18next";
import { formatLocale, i18n } from "../i18n";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as v from "valibot";
import { CircleCheck, CircleX, Clock, HardDrive, Link, Lock, TriangleAlert } from "lucide-react";
import { Button } from "./button";
import { ProfileEditor } from "./profile-editor";
import type { SettingsClient } from "./client";
import type { ServiceClient } from "./service-client";
import {
  Badge,
  checkClass,
  controlClass,
  fieldClass,
  Panel,
  Row,
  RowList,
  RowSub,
  RowTitle,
  StatusLines,
} from "./ui";

/** How often the page checks whether the first sync after pairing finished. */
export const SYNC_POLL_MS = 10_000;

type ServiceMessage = string | { key: string; values?: Record<string, string | number> };

function errorMessage(error: ServiceErrorCode, origin?: string): ServiceMessage {
  switch (error) {
    case "profile-required":
      return "This account already has settings. Choose which profile this device uses, then pair.";
    case "profile-not-found":
      return "That profile was deleted. Choose another one, then pair.";
    case "profile-name-taken":
      return "Another profile already has that name. Choose that profile or another name.";
    case "storage-unavailable":
      return "Pateat could not read or save its service connection on this device.";
    case "storage-corrupt":
      return "Pateat cannot read its saved service connection. Forget it here, then revoke the old device on the service's management page if it was paired.";
    case "site-access-needed":
      return "Chrome does not let Pateat reach this service. Allow site access when Chrome asks, or in Pateat's site access settings in Chrome.";
    case "unreachable":
      return "The service could not be reached. Check the address, then try again.";
    case "rate-limited":
      return "The service asked Pateat to slow down. Wait a minute, then try again.";
    case "unexpected-response":
      return "The service gave an unexpected answer. Check the address, then try again.";
    case "sign-in-needed":
      return {
        key: "Sign in to {{origin}} first: open the sign-in page, then come back here. If the service refuses your account, ask its operator.",
        values: origin ? { origin } : {},
      };
    case "sign-in-rejected":
      return "The service did not accept your sign-in.";
    case "extension-not-allowed":
      return "This service does not accept this build of Pateat. Its operator must add this extension's ID to PAIRING_EXTENSION_IDS.";
    case "pairing-unavailable":
      return "Pairing is not configured on this service.";
    case "access-keys-unavailable":
      return "The service could not check your sign-in. Try again later.";
    case "wrong-state":
      return "The connection changed elsewhere. This page now shows its current state.";
    case "invalid-request":
      return "That request was not valid.";
    case "recipes-not-kept":
      return "The recipes could not be kept on this device, so it is still paired. Disconnect and delete them, or try again.";
  }
}

/** A pairing the user asked for that has not succeeded yet. */
type Attempt = { origin: string; label: string; error: ServiceErrorCode };

/** The radio value that creates a new profile instead of taking an existing one. */
const NEW_PROFILE = "new";

/**
 * A pairing to an existing profile that would replace this device's own site settings
 * (ADR 0076): the counts are what this device holds now.
 */
type Replacement = {
  origin: string;
  label: string;
  profile: { id: string; name: string };
  exclusions: number;
  allowed: number;
  reprompt: number;
  defaults: number;
  pageRules: number;
  pageDefaultsChanged: boolean;
  /** Sites with a default card (ADR 0035), and whether one is set for all sites. */
  cardSites: number;
  cardAll: boolean;
};

export function ServiceConnection({
  client,
  pollMs = SYNC_POLL_MS,
  settingsClient,
}: {
  client: ServiceClient;
  pollMs?: number;
  settingsClient?: SettingsClient;
}) {
  const { t } = useTranslation(undefined, { i18n });
  const text = (value: ServiceMessage) =>
    typeof value === "string"
      ? t(value)
      : t(value.key, { origin: t("the service"), ...value.values });
  const syncTime = (value: number) => {
    try {
      return Temporal.Instant.fromEpochMilliseconds(value).toLocaleString(formatLocale(), {
        dateStyle: "medium",
        timeStyle: "short",
      });
    } catch {
      return t("at an unknown time");
    }
  };
  const [state, setState] = useState<ServiceState | undefined>();
  const [message, setMessage] = useState<ServiceMessage>("");
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState("");
  const [profiles, setProfiles] = useState<{ id: string; name: string }[]>([]);
  // An existing profile's ID, NEW_PROFILE, or "" before the user chose.
  const [profileChoice, setProfileChoice] = useState("");
  const [profileName, setProfileName] = useState("");
  const [replacement, setReplacement] = useState<Replacement | undefined>();
  // The disconnect waiting for the choice to keep or delete the synced recipes (ADR 0040).
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  // The profile whose replacement the user confirmed; retries do not ask again.
  const confirmedProfile = useRef("");
  const [label, setLabel] = useState("Chrome");
  const [addressError, setAddressError] = useState("");
  const [labelError, setLabelError] = useState("");
  const [profileError, setProfileError] = useState("");
  const [corrupt, setCorrupt] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | undefined>();
  const mounted = useRef(true);
  const checking = useRef(false);
  // Acquire synchronously: React state alone cannot stop a double click.
  const acting = useRef(false);
  // A one-shot retry for when the user comes back from the sign-in tab.
  const retryOnReturn = useRef<{ origin: string; label: string } | undefined>(undefined);
  const addressInput = useRef<HTMLInputElement>(null);
  const labelInput = useRef<HTMLInputElement>(null);
  const profileGroup = useRef<HTMLFieldSetElement>(null);
  // Counts edits so a request that answers after one does not leave a retry behind.
  const edits = useRef(0);

  /** An edited address or device name is a new request: drop the old one's retry. */
  function edited() {
    edits.current += 1;
    retryOnReturn.current = undefined;
    setAttempt(undefined);
    // The warning names the address and device name it was shown for.
    setReplacement(undefined);
  }

  function receive(response: ServiceResponse, success?: ServiceMessage) {
    if (!mounted.current) return;
    // Any response carrying a state proves the stored record is readable.
    if (response.ok || response.state) setCorrupt(false);
    else if (response.error === "storage-corrupt") setCorrupt(true);
    // A disconnect from elsewhere drops the pending choice, so a later pairing never
    // shows it unasked.
    if (response.state && response.state.kind !== "connected") setConfirmingDisconnect(false);
    if (response.ok) {
      setState(response.state);
      if (success !== undefined) setMessage(success);
    } else {
      if (response.state) setState(response.state);
      if (response.profiles) {
        const listed = response.profiles;
        setProfiles(listed);
        // Keep a choice that still exists; a deleted one must be chosen again.
        setProfileChoice((choice) =>
          choice === NEW_PROFILE || listed.some((profile) => profile.id === choice) ? choice : "",
        );
      }
      setMessage(errorMessage(response.error));
    }
  }
  async function act(run: () => Promise<void>) {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    try {
      await run();
    } catch {
      if (mounted.current) setMessage("Pateat did not answer. Reload this page to try again.");
    } finally {
      acting.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  /**
   * Opens the sign-in page and retries once when this page is shown again,
   * unless the address or device name was edited while the tab opened.
   */
  async function openSignIn(origin: string, name: string) {
    const edit = edits.current;
    await client.openSignIn(origin);
    if (edit === edits.current) retryOnReturn.current = { origin, label: name };
  }

  /**
   * Sends one pairing request. Only the Pair click itself opens the sign-in page;
   * a retry that still needs a sign-in leaves that to the "Open sign-in page" button.
   * `edit` is the edit count when the user asked; an edit since then drops the retry.
   */
  async function pair(origin: string, name: string, signInTab: boolean, edit = edits.current) {
    retryOnReturn.current = undefined;
    const response = await client.pair(
      origin,
      name,
      profileChoice === NEW_PROFILE
        ? { newProfile: profileName.trim() }
        : profileChoice
          ? { profileId: profileChoice }
          : undefined,
    );
    if (!mounted.current) return;
    if (response.ok) {
      setAttempt(undefined);
      setProfiles([]);
      setProfileChoice("");
      receive(response, "This device is paired.");
      return;
    }
    receive(response);
    if (edit !== edits.current || (response.state && response.state.kind !== "disconnected")) {
      setAttempt(undefined);
      return;
    }
    // The profile choice below answers these; there is nothing to retry as it was.
    if (response.profiles) {
      setAttempt(undefined);
      return;
    }
    setAttempt({ origin, label: name, error: response.error });
    if (response.error !== "sign-in-needed") return;
    if (signInTab) {
      await openSignIn(origin, name);
      if (mounted.current)
        setMessage({
          key: "Sign in to {{origin}} in the new tab, then come back here. If the service refuses your account, ask its operator.",
          values: { origin },
        });
    } else setMessage(errorMessage("sign-in-needed", origin));
  }

  /**
   * Pairs, unless the chosen existing profile would replace site settings this device
   * holds: then the warning below asks first (ADR 0076). A new profile keeps them.
   */
  async function pairOrWarn(
    origin: string,
    name: string,
    signInTab: boolean,
    edit = edits.current,
  ) {
    const profile = profiles.find((entry) => entry.id === profileChoice);
    if (profile && confirmedProfile.current !== profile.id) {
      const local = await settingsClient?.getSettings().catch(() => undefined);
      if (!mounted.current) return;
      // Unreadable local settings still warn: they may hold entries.
      const settings = local?.ok ? local.snapshot.settings : undefined;
      const exclusions = settings ? settings.excludedSites.length : -1;
      const allowed = settings ? (settings.allowedSites?.length ?? 0) : -1;
      const reprompt = settings ? settings.repromptSites.length : -1;
      const defaults = settings ? settings.siteDefaults.length : -1;
      const pageRules = settings ? (settings.sitePagePermissions?.length ?? 0) : -1;
      const pageDefaultsChanged =
        settings !== undefined &&
        pagePermissionDocument(settings).pagePermissionDefaults !== undefined;
      const cardSites = settings ? (settings.cardSiteDefaults?.length ?? 0) : -1;
      const cardAll = settings?.cardDefault !== undefined;
      // Allowed sites that are on but empty are a setting too: Pateat runs nowhere (ADR 0077).
      if (
        [exclusions, allowed, reprompt, defaults, pageRules, cardSites].some(
          (count) => count !== 0,
        ) ||
        settings?.allowedSitesEnabled ||
        pageDefaultsChanged ||
        cardAll
      ) {
        setReplacement({
          origin,
          label: name,
          profile,
          exclusions,
          allowed,
          reprompt,
          defaults,
          pageRules,
          pageDefaultsChanged,
          cardSites,
          cardAll,
        });
        return;
      }
    }
    await pair(origin, name, signInTab, edit);
  }

  useEffect(() => {
    mounted.current = true;
    void client.get().then(
      (response) => receive(response),
      () => setMessage("Pateat did not answer. Reload this page to try again."),
    );
    return () => {
      mounted.current = false;
    };
    // `receive` touches only state setters and refs; load once per client.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [client]);

  // Coming back from the sign-in tab retries once. Focus and visibility often fire
  // together, so the first one takes the retry; the tab opening only hides this page.
  // The retry passes no sign-in tab, so only a click ever opens one.
  const retryAfterSignIn = useEffectEvent(() => {
    const pending = retryOnReturn.current;
    if (!pending || document.visibilityState !== "visible" || acting.current) return;
    retryOnReturn.current = undefined;
    void act(() => pair(pending.origin, pending.label, false));
  });
  useEffect(() => {
    const returned = () => retryAfterSignIn();
    const controller = new AbortController();
    const { signal } = controller;
    document.addEventListener("visibilitychange", returned, { signal });
    window.addEventListener("focus", returned, { signal });
    return () => controller.abort();
  }, []);

  // The first sync runs in the background after pairing; show when it finishes.
  const awaitingSync =
    state?.kind === "connected" &&
    state.syncedAt === undefined &&
    !state.rejected &&
    !state.cacheFull &&
    !state.settingsLimited;
  useEffect(() => {
    if (!awaitingSync) return;
    const timer = setInterval(() => {
      if (checking.current || acting.current) return;
      checking.current = true;
      void client
        .get()
        .then(
          (response) => receive(response),
          () => undefined,
        )
        .finally(() => {
          checking.current = false;
        });
    }, pollMs);
    return () => clearInterval(timer);
    // `receive` touches only state setters and refs; restart only when waiting toggles.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [client, awaitingSync, pollMs]);

  // The counted warning lists no page behavior, so its changes are named separately.
  const pageReplacement =
    replacement &&
    (replacement.pageDefaultsChanged
      ? replacement.pageRules > 0
        ? t("Your page behavior defaults and {{count}} site rule are replaced too.", {
            count: replacement.pageRules,
          })
        : t("Your page behavior defaults are replaced too.")
      : replacement.pageRules > 0
        ? t("Your {{count}} page behavior site rule is replaced too.", {
            count: replacement.pageRules,
          })
        : undefined);
  // Default cards too; unreadable settings may hold them.
  const cardReplacement =
    replacement &&
    (replacement.cardSites < 0
      ? t("Your default cards are replaced too.")
      : replacement.cardAll
        ? replacement.cardSites > 0
          ? t(
              "Your default card for all sites and your default cards for {{count}} sites are replaced too.",
              { count: replacement.cardSites },
            )
          : t("Your default card for all sites is replaced too.")
        : replacement.cardSites > 0
          ? t("Your default cards for {{count}} sites are replaced too.", {
              count: replacement.cardSites,
            })
          : undefined);

  return (
    <Panel id="sync" headingId="sync-service-heading" title={t("Sync service")}>
      <output
        id="sync-service-status"
        className="settings-status block text-sm leading-5"
        aria-live="polite"
        aria-atomic="true"
      >
        {message ? text(message) : ""}
      </output>
      {corrupt && (
        <div>
          <Button
            id="sync-service-forget"
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void act(async () => receive(await client.forget(), "Saved connection forgotten."))
            }
          >
            {t("Forget saved connection")}
          </Button>
        </div>
      )}
      {state?.kind === "disconnected" && state.keptRecipes !== undefined && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <StatusLines
            id="sync-service-kept-recipes"
            lines={[
              state.keptRecipes < 0
                ? {
                    tone: "err",
                    icon: CircleX,
                    text: t(
                      "The recipes kept on this device cannot be read. Delete them to start again.",
                    ),
                  }
                : {
                    tone: "ok",
                    icon: HardDrive,
                    text: t("keptRecipes", { count: state.keptRecipes }),
                  },
            ]}
          />
          <Button
            id="sync-service-delete-recipes"
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void act(async () =>
                receive(
                  await client.deleteRecipes(),
                  "The recipes kept on this device were deleted.",
                ),
              )
            }
          >
            {t("Delete recipes on this device")}
          </Button>
        </div>
      )}
      {state?.kind === "disconnected" && (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const origin = normalizeServiceOrigin(address);
            const name = v.safeParse(deviceLabelSchema, label);
            const newName = profileName.trim();
            const profile =
              profiles.length > 0 && !profileChoice
                ? "Choose a profile for this device."
                : profileChoice === NEW_PROFILE && !v.safeParse(profileNameSchema, newName).success
                  ? newName
                    ? "Use a profile name of up to 64 characters without control characters."
                    : "Enter a name for the new profile."
                  : "";
            // Each field shows its own error, and the first invalid one takes focus
            // after the error is linked, so the field is announced with it.
            flushSync(() => {
              setAddressError(
                origin ? "" : "Enter an HTTPS address such as https://pateat.example.com.",
              );
              setLabelError(
                name.success
                  ? ""
                  : // A name of invisible characters alone looks empty, so it reads as missing.
                    VISIBLE_LABEL_CHARACTER.test(label)
                    ? "Use a device name of up to 64 characters without control characters, line breaks or text-direction marks."
                    : "Enter a device name.",
              );
              setProfileError(profile);
            });
            if (!origin) addressInput.current?.focus();
            else if (!name.success) labelInput.current?.focus();
            else if (profile)
              profileGroup.current
                ?.querySelector<HTMLInputElement>(
                  profileChoice === NEW_PROFILE ? "#sync-service-profile-name" : "input",
                )
                ?.focus();
            if (!origin || !name.success || profile) return;
            // Read before the site access prompt, so an edit while it is open counts.
            const edit = edits.current;
            void act(async () => {
              // Requested before any other await so Chrome still sees the click.
              if (!(await client.requestSiteAccess(origin))) {
                if (mounted.current) setMessage(errorMessage("site-access-needed"));
                return;
              }
              await pairOrWarn(origin, name.output, true, edit);
            });
          }}
        >
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <label className={fieldClass}>
              {t("Service address")}
              <input
                id="sync-service-address"
                ref={addressInput}
                className={controlClass}
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://pateat.example.com"
                value={address}
                aria-invalid={addressError ? true : undefined}
                aria-describedby={addressError ? "sync-service-address-error" : undefined}
                onChange={(event) => {
                  setAddress(event.target.value);
                  edited();
                }}
              />
            </label>
            <label className={fieldClass}>
              {t("Device name")}
              <input
                id="sync-service-label"
                ref={labelInput}
                className={controlClass}
                type="text"
                maxLength={64}
                autoComplete="off"
                value={label}
                aria-invalid={labelError ? true : undefined}
                aria-describedby={labelError ? "sync-service-label-error" : undefined}
                onChange={(event) => {
                  setLabel(event.target.value);
                  edited();
                }}
              />
            </label>
          </div>
          {profiles.length > 0 && (
            <fieldset
              ref={profileGroup}
              className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
              aria-describedby={
                profileError && profileChoice !== NEW_PROFILE
                  ? "sync-service-profile-hint sync-service-profile-error"
                  : "sync-service-profile-hint"
              }
              disabled={busy || replacement !== undefined}
            >
              <legend className="mb-1.5 p-0 text-sm font-semibold">{t("Settings profile")}</legend>
              <p id="sync-service-profile-hint" className="m-0 text-sm text-ink-muted">
                {t(
                  "A profile holds site exclusions, allowed sites, page behavior, sites that ask for the master password, saved accounts and default cards. Devices that share one share them; account bindings are shared by every profile.",
                )}
              </p>
              {profiles.map((profile) => (
                <label key={profile.id} className={checkClass}>
                  <input
                    type="radio"
                    name="sync-service-profile"
                    value={profile.id}
                    checked={profileChoice === profile.id}
                    onChange={() => setProfileChoice(profile.id)}
                  />
                  {profile.name}
                </label>
              ))}
              <label className={checkClass}>
                <input
                  type="radio"
                  name="sync-service-profile"
                  value={NEW_PROFILE}
                  checked={profileChoice === NEW_PROFILE}
                  onChange={() => {
                    setProfileChoice(NEW_PROFILE);
                    setProfileName((current) => current || label.trim());
                  }}
                />
                {t("New profile with this device's site settings")}
              </label>
              {profileChoice === NEW_PROFILE && (
                <label className={`${fieldClass} sm:max-w-[50%]`}>
                  {t("New profile name")}
                  <input
                    id="sync-service-profile-name"
                    className={controlClass}
                    type="text"
                    maxLength={64}
                    autoComplete="off"
                    value={profileName}
                    aria-invalid={profileError ? true : undefined}
                    aria-describedby={profileError ? "sync-service-profile-error" : undefined}
                    onChange={(event) => setProfileName(event.target.value)}
                  />
                </label>
              )}
            </fieldset>
          )}
          {replacement && (
            <fieldset
              aria-describedby={[
                "sync-service-replace-detail",
                ...(pageReplacement ? ["sync-service-replace-page"] : []),
                ...(cardReplacement ? ["sync-service-replace-cards"] : []),
                "sync-service-replace-keep",
              ].join(" ")}
              className="m-0 flex min-w-0 flex-col gap-3 rounded-xl border-0 bg-warning-tint px-4 py-3 text-sm/5"
            >
              <legend className="float-left m-0 flex w-full items-start gap-2 p-0 font-semibold">
                <TriangleAlert
                  aria-hidden
                  size={16}
                  strokeWidth={2}
                  className="mt-0.5 shrink-0 text-warning"
                />
                {t("Replace this device's site settings with {{profile}}'s?", {
                  profile: replacement.profile.name,
                })}
              </legend>
              <p id="sync-service-replace-detail" className="m-0">
                {replacement.exclusions < 0
                  ? t(
                      "This device's site exclusions, allowed sites, page behavior, sites that ask for the master password and saved accounts are removed and {{profile}}'s are used instead. Account bindings are kept.",
                      { profile: replacement.profile.name },
                    )
                  : t(
                      "This device's site exclusions ({{exclusions}}), allowed sites ({{allowed}}), sites that ask for the master password ({{reprompt}}) and saved accounts ({{defaults}}) are removed and {{profile}}'s are used instead. Account bindings are kept.",
                      {
                        profile: replacement.profile.name,
                        exclusions: replacement.exclusions,
                        allowed: replacement.allowed,
                        reprompt: replacement.reprompt,
                        defaults: replacement.defaults,
                      },
                    )}
              </p>
              {pageReplacement && (
                <p id="sync-service-replace-page" className="m-0">
                  {pageReplacement}
                </p>
              )}
              {cardReplacement && (
                <p id="sync-service-replace-cards" className="m-0">
                  {cardReplacement}
                </p>
              )}
              <p id="sync-service-replace-keep" className="m-0">
                {t("To keep them, create a new profile from this device instead.")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  id="sync-service-replace"
                  type="button"
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    const confirmed = replacement;
                    const edit = edits.current;
                    confirmedProfile.current = confirmed.profile.id;
                    setReplacement(undefined);
                    void act(async () => {
                      if (!(await client.requestSiteAccess(confirmed.origin))) {
                        if (mounted.current) setMessage(errorMessage("site-access-needed"));
                        return;
                      }
                      await pair(confirmed.origin, confirmed.label, true, edit);
                    });
                  }}
                >
                  {t("Pair and replace")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setReplacement(undefined);
                    setProfileChoice(NEW_PROFILE);
                    setProfileName((current) => current || label.trim());
                  }}
                >
                  {t("Create a new profile instead")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setReplacement(undefined)}
                >
                  {t("Back")}
                </Button>
              </div>
            </fieldset>
          )}
          {addressError && (
            <p id="sync-service-address-error" className="validation-error m-0" role="alert">
              {t(addressError)}
            </p>
          )}
          {labelError && (
            <p id="sync-service-label-error" className="validation-error m-0" role="alert">
              {t(labelError)}
            </p>
          )}
          {profileError && (
            <p id="sync-service-profile-error" className="validation-error m-0" role="alert">
              {t(profileError)}
            </p>
          )}
          <StatusLines
            muted
            lines={[
              {
                tone: "idle",
                icon: Lock,
                text: t(
                  "Syncs recipes, site exclusions, allowed sites, page behavior, default accounts and account bindings. Never sends vault values, passwords or keys.",
                ),
              },
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              id="sync-service-pair"
              type="submit"
              disabled={busy || replacement !== undefined}
            >
              {t("Pair this device")}
            </Button>
            {attempt && (
              <Button
                id="sync-service-retry"
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  const edit = edits.current;
                  void act(async () => {
                    // Requested before any other await so Chrome still sees the click.
                    if (!(await client.requestSiteAccess(attempt.origin))) {
                      if (mounted.current) setMessage(errorMessage("site-access-needed"));
                      return;
                    }
                    await pairOrWarn(attempt.origin, attempt.label, false, edit);
                  });
                }}
              >
                {t("Try again")}
              </Button>
            )}
            {attempt?.error === "sign-in-needed" && (
              <Button
                id="sync-service-sign-in"
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void act(() => openSignIn(attempt.origin, attempt.label))}
              >
                {t("Open sign-in page")}
              </Button>
            )}
          </div>
        </form>
      )}
      {state?.kind === "connected" && (
        <RowList>
          <Row
            icon={Link}
            main={
              <>
                <RowTitle>
                  <span>{new URL(state.origin).host}</span>
                  <Badge>{t("Paired")}</Badge>
                </RowTitle>
                <RowSub>{t("Named {{label}} on the service", { label: state.label })}</RowSub>
                <StatusLines
                  id="sync-service-recipes"
                  lines={[
                    state.rejected
                      ? {
                          tone: "err",
                          icon: CircleX,
                          text: t(
                            "The service no longer accepts this device. Logins keep using the recipes synced before; disconnect and pair again to sync.",
                          ),
                        }
                      : state.settingsLimited
                        ? {
                            tone: "warn",
                            icon: TriangleAlert,
                            text: t(
                              "The service could not save your settings because shared account bindings, personal-detail links and SSO mappings would make a settings profile too large. Your changes stay on this device, and changes from your other devices are not applied here either. Remove some entries from the affected profiles to resume sync.",
                            ),
                          }
                        : state.cacheFull
                          ? {
                              tone: "warn",
                              icon: TriangleAlert,
                              text: t(
                                "Your recipes or settings no longer fit on this device, so newer changes are not applied. Logins keep using what was synced before.",
                              ),
                            }
                          : state.syncedAt === undefined
                            ? {
                                tone: "idle",
                                icon: Clock,
                                text: t("Recipes and settings not synced yet"),
                              }
                            : {
                                tone: "ok",
                                icon: CircleCheck,
                                text: t("Recipes and settings synced {{time}}", {
                                  time: syncTime(state.syncedAt),
                                }),
                              },
                  ]}
                />
              </>
            }
            actions={
              <Button
                id="sync-service-disconnect"
                type="button"
                variant="danger"
                disabled={busy || confirmingDisconnect}
                onClick={() => setConfirmingDisconnect(true)}
              >
                {t("Disconnect this device")}
              </Button>
            }
          />
        </RowList>
      )}
      {state?.kind === "connected" && confirmingDisconnect && (
        <fieldset
          aria-describedby="sync-service-disconnect-detail"
          className="m-0 flex min-w-0 flex-col gap-3 rounded-xl border-0 bg-warning-tint px-4 py-3 text-sm/5"
        >
          <legend className="float-left m-0 flex w-full items-start gap-2 p-0 font-semibold">
            <TriangleAlert
              aria-hidden
              size={16}
              strokeWidth={2}
              className="mt-0.5 shrink-0 text-warning"
            />
            {t("Keep the synced recipes on this device?")}
          </legend>
          <p id="sync-service-disconnect-detail" className="m-0">
            {t(
              "Kept recipes stay this device's own, so logins go on without the service, and a service paired later receives them once. Settings stay on this device either way.",
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["sync-service-disconnect-keep", "outline", true, "Disconnect and keep recipes"],
                [
                  "sync-service-disconnect-delete",
                  "danger",
                  false,
                  "Disconnect and delete recipes",
                ],
              ] as const
            ).map(([id, variant, keepRecipes, choice]) => (
              <Button
                key={id}
                id={id}
                type="button"
                variant={variant}
                disabled={busy}
                onClick={() => {
                  const origin = state.origin;
                  setConfirmingDisconnect(false);
                  void act(async () => {
                    const response = await client.disconnect(keepRecipes);
                    receive(
                      response,
                      response.ok && response.revoked === false
                        ? {
                            key: "Disconnected on this device, but the service could not confirm it. Revoke this device from {{url}} in a browser that can open it.",
                            values: { url: `${origin}/manage` },
                          }
                        : "Disconnected. The service no longer accepts this device.",
                    );
                  });
                }}
              >
                {t(choice)}
              </Button>
            ))}
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmingDisconnect(false)}
            >
              {t("Back")}
            </Button>
          </div>
        </fieldset>
      )}
      {state?.kind === "connected" && client.profileEditor && settingsClient && (
        <ProfileEditor
          key={state.origin}
          origin={state.origin}
          service={client.profileEditor}
          local={settingsClient}
        />
      )}
    </Panel>
  );
}
