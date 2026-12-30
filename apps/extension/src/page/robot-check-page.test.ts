import { afterEach, describe, expect, it } from "vitest";
import { robotCheckPage } from "./robot-check-page";
import { pageSigns } from "./sign-in-state";

// Cloudflare's managed challenge page as auth.openai.com answered with on 2026-12-29 (#2559),
// reduced to a synthetic page; its scripts are inert here.
const inline =
  '<script type="text/plain">(function(){window._cf_chl_opt = {cType: "managed"};}())</script>';
const orchestrate =
  '<script type="text/plain" src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1?ray=x"></script>';
const detections =
  '<script type="text/plain">window.__CF$cv$params={r:"x"};</script><script type="text/plain" src="/cdn-cgi/challenge-platform/h/g/scripts/jsd/main.js"></script>';
const turnstile =
  '<iframe width="300" height="65" src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x"></iframe>';
const check =
  '<h1>login.example</h1><h2>Performing security verification</h2><input type="hidden" name="cf-turnstile-response">';

describe("a page that is only a robot check", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it.each([
    ["its inline options", inline],
    ["its script", orchestrate],
  ])("is told by %s, and counts as a CAPTCHA unsolved with or without its box", (_name, script) => {
    for (const box of ["", turnstile]) {
      document.body.innerHTML = check + box + script;
      expect(robotCheckPage(document)).toBe(true);
      expect(pageSigns(document)).toMatchObject({
        captcha: true,
        captchaUnsolved: true,
        robotCheck: true,
      });
    }
    // Passed, while the site's page has not loaded yet.
    document.querySelector("input")!.value = "token";
    expect(pageSigns(document)).toMatchObject({ captchaUnsolved: true, robotCheck: true });
  });

  it.each([
    ["the site's page with the script Cloudflare adds", `<h1>Home</h1>${detections}`],
    ["a form with a Turnstile box", `<form><input type="email">${turnstile}</form>${detections}`],
    ["a page that asks for something", `<input type="email">${inline}`],
    ["a page with the check's words alone", check],
    [
      "a page whose own script looks for the options",
      `<h1>Home</h1><script type="text/plain">if (window._cf_chl_opt === undefined) run();
        if (window._cf_chl_opt == null) run();</script>`,
    ],
  ])("is not %s", (_name, html) => {
    document.body.innerHTML = html;
    expect(robotCheckPage(document)).toBe(false);
    expect(pageSigns(document)).not.toHaveProperty("robotCheck");
  });

  // The whole page as Chrome holds it once its check runs, with the parts it hides.
  it("is told on the challenge page with its hidden inputs, notices and links", () => {
    document.body.innerHTML = `<div class="main-wrapper" role="main"><div class="main-content">
      <h1>login.example</h1><h2>Performing security verification</h2>
      <div id="challenge-widget">${turnstile}
        <input type="hidden" name="cf-turnstile-response" value=""></div>
      <form id="challenge-form" action="/otp?__cf_chl_f_tk=x" method="POST">
        <input type="hidden" name="md" value="x"><textarea style="display: none"></textarea>
        <label><input type="checkbox"> Verify you are human</label></form>
      <noscript><input type="text"></noscript></div></div>${inline}${orchestrate}
      <div role="contentinfo">Ray ID: <code>0</code>
        <a href="https://www.cloudflare.com/privacypolicy/">Privacy</a></div>`;
    expect(robotCheckPage(document)).toBe(true);
    // The check shows on a page of the site, such as one that asks for a code beside it.
    document.querySelector("form")!.insertAdjacentHTML("beforeend", '<input name="code">');
    expect(robotCheckPage(document)).toBe(false);
  });

  it("is not the site's page with a code field in a shadow root", () => {
    document.body.innerHTML = `<div id="host"></div>${inline}`;
    document.querySelector("#host")!.attachShadow({ mode: "open" }).innerHTML =
      '<input autocomplete="one-time-code">';
    expect(robotCheckPage(document)).toBe(false);
  });
});
