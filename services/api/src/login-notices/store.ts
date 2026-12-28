// The sign-ins Pateat made in the last hour, kept in the owner's `CodeWaits` object, and the
// choice of the one that explains a site's notice (ADR 0095).

/** How long before the notice's receipt a sign-in may be reported. */
export const SIGN_IN_WINDOW_MS = 5 * 60 * 1000;
/**
 * How long after the notice's receipt a sign-in may be reported: a login through an identity
 * provider is known only once its page came back, about when the notice arrives.
 */
export const SIGN_IN_LATE_MS = 30 * 1000;
/** How long a sign-in is kept: fumi may offer a mail late, as after an outage of its own. */
export const SIGN_IN_KEPT_MS = 60 * 60 * 1000;

/** A login of a device as it signs in to a site: its random ID, the site and the host. */
export type SignIn = {
  deviceId: string;
  login: string;
  /** The host's registrable domain. */
  site: string;
  host: string;
};

/** What the choice reads of a notice. */
export type SignInNotice = {
  /** The registrable domain of its authenticated domain. */
  site: string;
  /** The site's hosts its text names. */
  named: readonly string[];
  /** The site's hosts the owner's login records hold. */
  loginHosts: readonly string[];
  /** When fumi received it, in milliseconds. */
  received: number;
};

/** Makes the table in the object's constructor. */
export function createSignInTable(sql: SqlStorage) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS sign_ins (
      device_id TEXT NOT NULL,
      login TEXT NOT NULL,
      site TEXT NOT NULL,
      host TEXT NOT NULL,
      first_at INTEGER NOT NULL,
      last_at INTEGER NOT NULL,
      claimed_by TEXT,
      PRIMARY KEY (device_id, login, host)
    )`);
}

/**
 * Keeps a sign-in reported now. One login reports several times, as it sends the password,
 * then a code, then once it is signed in, and may move to another host of its site: all of
 * it is one sign-in to the site, so a new host takes over the notice the login explained.
 */
export function keepSignIn(sql: SqlStorage, signIn: SignIn, now: number) {
  sql.exec(
    `INSERT INTO sign_ins (device_id, login, site, host, first_at, last_at, claimed_by)
      VALUES (?1, ?2, ?3, ?4, ?5, ?5, (
        SELECT max(claimed_by) FROM sign_ins WHERE device_id = ?1 AND login = ?2 AND site = ?3
      ))
      ON CONFLICT (device_id, login, host) DO UPDATE SET last_at = excluded.last_at`,
    signIn.deviceId,
    signIn.login,
    signIn.site,
    signIn.host,
    now,
  );
}

/**
 * Takes the sign-in that explains `notice` for the operation, and says whether there is one:
 * one to the notice's site that no notice took yet, first or last reported from
 * `SIGN_IN_WINDOW_MS` before the notice to `SIGN_IN_LATE_MS` after it. Where the notice names
 * hosts the owner is known to log in to, as a workspace's own subdomain, it is one to such a
 * host. The latest is taken first, and with it every host of its login on the site.
 */
export function claimSignIn(sql: SqlStorage, notice: SignInNotice, operationId: string): boolean {
  const rows = sql
    .exec<{ device_id: string; login: string; host: string; free: number }>(
      `SELECT device_id, login, host, claimed_by IS NULL
        AND (first_at BETWEEN ?2 AND ?3 OR last_at BETWEEN ?2 AND ?3) AS free
        FROM sign_ins WHERE site = ?1 ORDER BY last_at DESC`,
      notice.site,
      notice.received - SIGN_IN_WINDOW_MS,
      notice.received + SIGN_IN_LATE_MS,
    )
    .toArray();
  const known = new Set([...notice.loginHosts, ...rows.map((row) => row.host)]);
  const hosts = notice.named.filter((host) => known.has(host));
  const found = rows.find((row) => row.free && (!hosts.length || hosts.includes(row.host)));
  if (!found) return false;
  sql.exec(
    "UPDATE sign_ins SET claimed_by = ? WHERE device_id = ? AND login = ? AND site = ?",
    operationId,
    found.device_id,
    found.login,
    notice.site,
  );
  return true;
}
