import {
  pagePermissionDefaultsSchema,
  pagePermissionDocument,
  resolvePagePermission,
  type LocalSettings,
  type PagePermissionDefaults,
  type PagePermissionKind,
  type SitePagePermission,
} from "@pateat/contracts";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import * as v from "valibot";
import { i18n } from "../i18n";
import { controlClass, fieldClass } from "./ui";

export const PAGE_PERMISSION_KINDS: PagePermissionKind[] = [
  "sign-in",
  "confirm",
  "personal-details",
];
export const PAGE_PERMISSIONS_SECTION = "page-permissions";
export type Permission = PagePermissionDefaults[PagePermissionKind];

/** `permissions` with `kind` set to `value`, or undefined when `kind` offers no such choice. */
export function withPagePermission<
  T extends { [K in PagePermissionKind]?: Permission | undefined },
>(permissions: T, kind: PagePermissionKind, value: Permission): T | undefined {
  return v.is(pagePermissionDefaultsSchema.entries[kind], value)
    ? { ...permissions, [kind]: value }
    : undefined;
}

export function pagePermissionName(kind: PagePermissionKind, t: TFunction): string {
  return t(
    {
      "sign-in": "Sign-in pages",
      confirm: "Verification while signed in",
      "personal-details": "Other personal-detail forms",
    }[kind],
  );
}

export function pagePermissionLabel(permission: Permission, t: TFunction): string {
  return t({ auto: "Auto", fill: "Fill only", off: "Off" }[permission]);
}

/** The source after removing this host's override for this kind, keeping every other rule. */
export function inheritedPagePermission(
  settings: LocalSettings,
  hostname: string,
  kind: PagePermissionKind,
) {
  const inherited = {
    ...settings,
    sitePagePermissions: (settings.sitePagePermissions ?? []).flatMap((row) => {
      if (row.hostname !== hostname) return [row];
      const permissions = { ...row.permissions };
      delete permissions[kind];
      return Object.keys(permissions).length ? [{ ...row, permissions }] : [];
    }),
  };
  return resolvePagePermission(inherited, `https://${hostname}`, kind);
}

export function pagePermissionSource(
  settings: LocalSettings,
  hostname: string,
  kind: PagePermissionKind,
  t: TFunction,
): string {
  const selected = inheritedPagePermission(settings, hostname, kind);
  if (!selected) return t("Use profile default");
  return selected.source === "site"
    ? t("Use {{hostname}}'s rule ({{behavior}})", {
        hostname: selected.hostname,
        behavior: pagePermissionLabel(selected.permission, t),
      })
    : t("Use profile default ({{behavior}})", {
        behavior: pagePermissionLabel(selected.permission, t),
      });
}

/** The default choices and an empty rule list use the same absent representation as sync. */
export function normalizePagePermissionSettings(settings: LocalSettings): void {
  const document = pagePermissionDocument(settings);
  delete settings.pagePermissionDefaults;
  delete settings.sitePagePermissions;
  Object.assign(settings, document);
}

/** Changes one kind without widening scope or dropping the row's other kinds. */
export function setSitePagePermission(
  settings: LocalSettings,
  hostname: string,
  kind: PagePermissionKind,
  value: Permission | "inherit",
): void {
  const rows = settings.sitePagePermissions ?? [];
  const previous = rows.find((entry) => entry.hostname === hostname);
  const kept: SitePagePermission["permissions"] = { ...previous?.permissions };
  delete kept[kind];
  const permissions = value === "inherit" ? kept : withPagePermission(kept, kind, value);
  if (!permissions) return;
  settings.sitePagePermissions = rows.filter((entry) => entry.hostname !== hostname);
  if (Object.keys(permissions).length)
    settings.sitePagePermissions.push({
      hostname,
      includeSubdomains: previous?.includeSubdomains ?? false,
      permissions,
    });
  normalizePagePermissionSettings(settings);
}

export function PagePermissionSelect({
  kind,
  value,
  inherited,
  disabled,
  id,
  onChange,
}: {
  kind: PagePermissionKind;
  value: Permission | "inherit";
  inherited?: string;
  disabled?: boolean;
  id: string;
  onChange(value: Permission | "inherit"): void;
}) {
  const { t } = useTranslation(undefined, { i18n });
  return (
    <label className={fieldClass} htmlFor={id}>
      {pagePermissionName(kind, t)}
      <select
        id={id}
        className={controlClass}
        value={value}
        disabled={disabled}
        // The options below are the only values the select can hold.
        onChange={(event) => onChange(event.target.value as Permission | "inherit")}
      >
        {inherited && <option value="inherit">{inherited}</option>}
        {kind === "sign-in" ? (
          <option value="auto">{t("Auto")}</option>
        ) : (
          <option value="off">{t("Off")}</option>
        )}
        <option value="fill">{t("Fill only")}</option>
      </select>
    </label>
  );
}

export function PagePermissionNotes() {
  const { t } = useTranslation(undefined, { i18n });
  return (
    <div className="flex flex-col gap-2 text-sm text-ink-muted">
      <p className="m-0">
        {t(
          "Auto fills and submits sign-in pages. Fill only leaves buttons and verification codes to you. Fields that advance or submit the page stay empty. Choosing an account in the popup logs in with presses.",
        )}
      </p>
      <p className="m-0">
        {t(
          "Verification pages fill by themselves only after a confirmed Pateat login in the same tab, using that account; Fill in the popup fills one with the account you choose. Off leaves them alone and hides Fill. Codes go in too, also where money may move, and some pages send themselves once a code is complete. A page that only confirms who you are is also submitted, once per login; other buttons stay with you. A passkey asked for again is answered with that login's account right after a click or key press on the page, except where money may move.",
        )}
      </p>
      <p className="m-0">
        {t(
          "Outside a login, Pateat fills only card forms, when you press Fill in the popup. Once you chose the card there, the expiry date and security code a site asks for after a login go in by themselves, with the last 4 digits of the bank account it is paid from when the page names the bank. Off leaves them all alone. Personal details asked during a login follow the sign-in setting.",
        )}
      </p>
    </div>
  );
}
