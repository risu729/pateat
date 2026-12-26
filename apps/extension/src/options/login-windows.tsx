import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppWindow, Info, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n";
import { LOGIN_WINDOWS_SECTION } from "../login/windows-permission";
import { Button } from "./button";
import { Panel, StatusLines } from "./ui";

/** This Chrome's permission to allow a site's windows during a login, which is never synced. */
export interface LoginWindowsClient {
  permitted(): Promise<boolean>;
  /** Chrome's own question; called from the click itself, as it needs the person's action. */
  request(): Promise<boolean>;
  /** Clears what Pateat allowed and gives the permission back; false when it could not. */
  withdraw(): Promise<boolean>;
}

const QUERY_KEY = ["login-windows-permission"];

/**
 * Lets the person allow Pateat to open the way for a site's windows during its login, and take
 * that back (ADR 0009 amendment of 2026-12-26). The popup's link opens the page here.
 */
export function LoginWindows({ client }: { client: LoginWindowsClient }) {
  const { t } = useTranslation(undefined, { i18n });
  const queryClient = useQueryClient();
  const permitted = useQuery({ queryKey: QUERY_KEY, queryFn: () => client.permitted() });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"request" | "withdraw">();
  useEffect(() => {
    if (window.location.hash !== `#${LOGIN_WINDOWS_SECTION}`) return;
    document.getElementById(LOGIN_WINDOWS_SECTION)?.scrollIntoView();
    document.getElementById("login-windows-permission")?.focus();
  }, []);
  const on = permitted.data === true;
  async function change(kind: "request" | "withdraw", answer: Promise<boolean>) {
    setBusy(true);
    setFailed(undefined);
    const done = await answer.catch(() => false);
    if (!done) setFailed(kind);
    await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    setBusy(false);
  }
  return (
    <Panel
      id={LOGIN_WINDOWS_SECTION}
      headingId="login-windows-heading"
      title={t("Windows opened at login")}
    >
      <p className="m-0 text-sm text-ink-muted">
        {t(
          "Some sites open their signed-in screen in a new window. Chrome may block that window, because Pateat pressed the login button and not you.",
        )}
      </p>
      <div>
        <Button
          id="login-windows-permission"
          type="button"
          variant={on ? "outline" : "default"}
          disabled={busy}
          focusableWhenDisabled
          onClick={() =>
            void (on ? change("withdraw", client.withdraw()) : change("request", client.request()))
          }
        >
          {on ? t("Stop allowing windows") : t("Allow windows during login")}
        </Button>
      </div>
      <div aria-live="polite">
        {failed && (
          <StatusLines
            lines={[
              {
                tone: "warn",
                icon: TriangleAlert,
                text:
                  failed === "request"
                    ? t("Chrome did not give the permission, so nothing changed.")
                    : t("Pateat could not give the permission back. Try again."),
              },
            ]}
          />
        )}
        <StatusLines
          id="login-windows-status"
          muted
          lines={[
            {
              tone: on ? "ok" : "idle",
              icon: AppWindow,
              text: on
                ? t(
                    "On: when Pateat presses a login or passkey button, it lets that site alone open windows. It stops when the login succeeds, and at the latest about 30 seconds after the press or the passkey. While you choose a passkey, it goes on for up to two and a half minutes. This includes a site whose pop-ups you blocked in Chrome.",
                  )
                : t(
                    "Off: Chrome may block such a window. You can also allow pop-ups for each site in Chrome yourself.",
                  ),
            },
            {
              tone: "idle",
              icon: Info,
              text: t(
                "Chrome's question names more than Pateat uses: the permission also covers settings such as cookies, JavaScript, location, microphone and camera. Pateat changes only pop-ups.",
              ),
            },
            { tone: "idle", icon: Info, text: t("Applies to this Chrome only.") },
          ]}
        />
      </div>
    </Panel>
  );
}
