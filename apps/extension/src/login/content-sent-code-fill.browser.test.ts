import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

// The fill of a code sent to the person (ADR 0092), as the document runs it: it types the
// code only into its empty input, while the page still says the code was sent and the
// person typed nothing into the code's inputs during the watch, whatever the worker
// believed when it sent the fill. Synthetic pages and values only.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
}));

vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: () => undefined,
      },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] === "login.operation.authorize") return true;
    if (message["type"] === "login.destination.check") return { ok: true };
    return { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  listeners.length = 0;
  sent.length = 0;
  document.body.innerHTML = "";
});

const id = (value: string) => ({ by: "id" as const, value });
const $ = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
/** Sends `message` to the content script and waits for its answer. */
async function ask(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      answer.value = value;
    });
  await vi.waitFor(() => expect(answer.value).toBeDefined(), { timeout: 10_000 });
  return answer.value;
}
const path = () => observedPath(location.pathname);
const watch = () =>
  ask({ type: "login.sent-code.watch", path: path(), target: id("code"), timeoutMs: 60_000 });
let operations = 0;
/** The document's answer to the `sent-code` handler's fill of `#code`, submitted by `#go`. */
async function fillCode() {
  operations += 1;
  const answer = (await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-sent-code",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-sent" },
      stepIndex: 2,
      step: {
        kind: "fill",
        effect: "prepare",
        path: path(),
        fields: [{ slot: "sent-code", target: id("code") }],
      },
    },
    values: [{ slot: "sent-code", value: "482913", secret: "otp" }],
    code: { submit: id("go") },
  })) as Record<string, unknown>;
  const { operationId: _operation, documentId: _document, ...rest } = answer;
  return rest;
}
async function install() {
  document.body.innerHTML = `<form><p id="hint">We emailed you a code.</p><input id="code" autocomplete="one-time-code" inputmode="numeric" aria-describedby="hint"><input id="other"><button id="go" type="button">Verify</button></form>`;
  uninstall = installLoginContent();
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
}
const typedReports = () => sent.filter((entry) => entry["type"] === "login.document.code-typed");

describe("the fill of a code sent to the person (ADR 0092)", () => {
  it("types the code into the empty input of a page that says it was sent", async () => {
    await install();
    expect(await watch()).toEqual({ ok: true });
    expect(await fillCode()).toEqual({ ok: true, mutation: "possible" });
    expect($("#code").value).toBe("482913");
    // Pateat's own typing is not the person's.
    expect(typedReports()).toEqual([]);
  });

  it("refuses the code when the person typed into its form just before the fill", async () => {
    await install();
    expect(await watch()).toEqual({ ok: true });
    await userEvent.type($("#other"), "4");
    // The worker sent the fill before it heard of the typing.
    expect(await fillCode()).toEqual({
      ok: false,
      reason: "value-mismatch",
      detail: "code-typed",
      mutation: "none",
    });
    expect($("#code").value).toBe("");
    expect(typedReports()).toHaveLength(1);
  });

  it("refuses the code when the page now asks for an authenticator app's code in place", async () => {
    await install();
    expect(await watch()).toEqual({ ok: true });
    // The person switched the page to another way to sign in, with the same input.
    $("#hint").textContent = "Enter the code from your authenticator app.";
    expect(await fillCode()).toEqual({
      ok: false,
      reason: "value-mismatch",
      detail: "code-not-sent",
      mutation: "none",
    });
    expect($("#code").value).toBe("");
  });

  it("refuses the code without a watch of the person's typing in the document", async () => {
    await install();
    expect(await fillCode()).toEqual({
      ok: false,
      reason: "value-mismatch",
      detail: "code-unwatched",
      mutation: "none",
    });
    expect($("#code").value).toBe("");
  });
});
