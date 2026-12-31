/**
 * United's page for the code it sends (#2336), as its script builds it on 2026-12-31: `said`
 * stands in a live region and in a `<label>` that belongs to no input, over six inputs that
 * declare no `maxlength`. Synthetic values only.
 */
export const labelCodePage = (said: string): string => `<main>
  <h1>Sign in for the best experience</h1>
  <div><form><div role="alert">${said}</div>
    <div>
      <div><div><label><span>${said}</span></label></div></div>
      <div><fieldset role="group">
        <div><label><span>Enter code</span></label><div></div></div>
        <div>${Array.from(
          { length: 6 },
          (_, at) =>
            `<div><input autocomplete="off" aria-label="Enter code Enter digit ${at + 1} of 6" aria-describedby="" inputmode="numeric" required></div>`,
        ).join("")}</div></fieldset></div>
    </div>
    <div><div><label><span>Remember this browser</span></label></div>
      <div><input type="checkbox" id="remember"><label for="remember">Don't require verification code again.</label></div></div>
    <div><button type="submit">Continue</button></div>
    <div><button type="button">Resend code</button> or <button type="button">try a different way</button></div>
  </form></div></main>`;
