import { useQuery } from "@tanstack/react-query";
import { AppWindow } from "lucide-react";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n";
import { LOGIN_WINDOWS_SECTION } from "../login/windows-permission";

/** What the link needs of the popup's host. */
export interface WindowPermissionHost {
  /** Whether Pateat may allow a site's windows during its login (ADR 0009). */
  windowsPermitted(): Promise<boolean>;
  openSettings(section?: string): void;
}

/**
 * Below the line that Chrome may have blocked a window (ADR 0029 amendment of 2026-12-26): the
 * way to the setting that lets Pateat allow it, while the person has not given that.
 */
export function WindowPermissionLink({ host }: { host: WindowPermissionHost }) {
  const { t } = useTranslation(undefined, { i18n });
  const permitted = useQuery({
    queryKey: ["login-windows-permission"],
    queryFn: () => host.windowsPermitted(),
  });
  if (permitted.data !== false) return null;
  return (
    <div>
      <a
        id="popup-allow-windows"
        href={`options.html#${LOGIN_WINDOWS_SECTION}`}
        className="popup-link popup-link--icon"
        onClick={(event) => {
          event.preventDefault();
          host.openSettings(LOGIN_WINDOWS_SECTION);
        }}
      >
        <AppWindow size={16} strokeWidth={2} aria-hidden="true" />
        {t("Or let Pateat allow windows during its logins, in settings")}
      </a>
    </div>
  );
}
