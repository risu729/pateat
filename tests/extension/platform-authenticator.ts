import type { BrowserContext } from "@playwright/test";

/** What a site reads where Pateat takes its passkey requests: see `readPlatform`. */
export const answered = [true, true, true];
/** What it reads from Chromium itself, which has no platform authenticator on Linux. */
export const native = [false, false, false];

/** What a new page at `url` reads: the function's answer and the two capabilities. */
export async function readPlatform(context: BrowserContext, url: string) {
  const tab = await context.newPage();
  await tab.goto(url);
  const answers = await tab.evaluate(async () => {
    const { userVerifyingPlatformAuthenticator, passkeyPlatformAuthenticator } =
      await PublicKeyCredential.getClientCapabilities();
    return [
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(),
      userVerifyingPlatformAuthenticator,
      passkeyPlatformAuthenticator,
    ];
  });
  await tab.close();
  return answers;
}
