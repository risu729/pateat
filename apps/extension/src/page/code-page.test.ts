import { beforeEach, describe, expect, it } from "vitest";
import { extractSignedInObservation } from "../observation/extract";
import { codePageDigest } from "./code-page";
import { targetCheck } from "./target-state";

// Beem's page after its mailed link (https://github.com/risu729/pateat/issues/2384, public
// script read on 2026-12-25): the code's input drops the `id` its label names, so nothing but
// its `maxlength` and placeholder tells it from any other text input.
const linkSent = `<main><h1>Beem Web</h1><p>Click on the link in the email we sent to
  <b>p***@example.com</b></p><p>Didn't get an email? <button>Try again</button></p></main>`;
const mobileCode = (more = "") => `<main><h1>Beem Web</h1><h1>Verify your mobile</h1><form>
  <div><label for="mobile-verify">6-digit code</label>
  <input placeholder="000000" maxlength="6" value=""></div>${more}
  <button type="submit">Verify</button></form></main>`;
const field = { by: "label", value: "[number]" } as const;

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("a code input that nothing marks as one (ADR 0092 amendment of 2026-12-25)", () => {
  it("changes the digest only where the login follows a mailed link", async () => {
    document.body.innerHTML = linkSent;
    const sent = [await codePageDigest(document), await codePageDigest(document, true)];
    expect(sent[0]).toBe(sent[1]);
    document.body.innerHTML = mobileCode();
    expect(await codePageDigest(document)).toBe(sent[0]);
    const code = await codePageDigest(document, true);
    expect(code).not.toBe(sent[0]);
    // The digits typed there change nothing.
    document.querySelector("input")!.value = "123";
    expect(await codePageDigest(document, true)).toBe(code);
  });

  it("is described by its visible name, with the label whose `for` names nothing", () => {
    document.body.innerHTML = mobileCode();
    const result = extractSignedInObservation();
    expect(result).toMatchObject({
      ok: true,
      observation: {
        complete: true,
        candidates: [
          { role: "text", target: field, label: "[number]-digit code", maxLength: 6 },
          { role: "button", target: { by: "text", value: "Verify" } },
        ],
      },
    });
    expect(targetCheck(document, field, "chosen-code")).toBe("ok");
  });

  it("is left out beside another such input, and without a length", () => {
    const roles = () => {
      const result = extractSignedInObservation();
      return result.ok ? result.observation.candidates.map(({ role }) => role) : result.reason;
    };
    document.body.innerHTML = mobileCode(`<input placeholder="Voucher" maxlength="8">`);
    expect(roles()).toEqual(["button"]);
    document.body.innerHTML = mobileCode().replace(`maxlength="6"`, "");
    expect(roles()).toEqual(["button"]);
  });

  it("does not take a label of another field for its own", () => {
    document.body.innerHTML = `<form><label for="other">Voucher</label>
      <input placeholder="000000" maxlength="6"><input id="other" type="checkbox">
      <button>Verify</button></form>`;
    const result = extractSignedInObservation();
    expect(result.ok && result.observation.candidates[0]).not.toHaveProperty("label", "Voucher");
  });

  it("leaves out an input whose visible name is in words", () => {
    document.body.innerHTML = `<p id="who">Hanako Yamada</p><form>
      <input aria-labelledby="who" maxlength="8"><button>Send</button></form>`;
    const result = extractSignedInObservation();
    expect(result.ok && result.observation.candidates.map(({ role }) => role)).toEqual(["button"]);
    expect(JSON.stringify(result)).not.toContain("Hanako");
  });

  it.each([
    ["a widget", `<div id="other" role="combobox"></div>`],
    ["a hidden input", `<input id="other" type="hidden">`],
  ])("does not take the label of %s for its own", (_, other) => {
    document.body.innerHTML = `<form><label for="other">Country</label>${other}
      <input placeholder="000000" maxlength="6"><button>Verify</button></form>`;
    const result = extractSignedInObservation();
    expect(JSON.stringify(result)).not.toContain("Country");
  });
});
