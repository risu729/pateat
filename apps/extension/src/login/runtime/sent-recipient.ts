import { recipientFits } from "../../service/code-waits";
import { RemoteReadError } from "../vault";

/**
 * How the address a code or a link was sent to compares with the item's username, on the
 * device only (owner, 2026-12-11 04:53 UTC): as `recipientFits`, with `unknown` for one that
 * cannot be compared, as an SMS's number, which is the one-wait rule's; or `unread` when a
 * remote vault did not give the username, as the code may have gone to another address. The
 * username is read from the vault only now, by `read` when the item has one, and dropped at
 * once.
 */
export async function recipientCheck(
  read: (() => Promise<string | undefined>) | undefined,
  recipient: string | null,
): Promise<ReturnType<typeof recipientFits> | "unread"> {
  let unread = false;
  let username = await read?.().catch((error: unknown) => {
    unread = error instanceof RemoteReadError;
    return undefined;
  });
  if (unread) return "unread";
  const fits = username ? recipientFits(recipient, username) : "unknown";
  username = "";
  return fits;
}
