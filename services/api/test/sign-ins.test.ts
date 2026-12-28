import { runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { codeWaitsOf } from "../src/routes/code-waits";
import { addDevice, api, enrollOwner, type Device } from "./sync/harness";

// `POST /v1/sign-ins` (ADR 0095). Synthetic owners, devices and example sites only.

const post = (device: Device | undefined, body: unknown, headers: Record<string, string> = {}) =>
  api(device, "/v1/sign-ins", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const login = "0198a1c2-0000-7000-8000-000000000001";
const report = { version: 1, login, origin: "https://login.bank.example" };

/** The owner's kept sign-ins. */
const kept = (device: Device) =>
  runInDurableObject(codeWaitsOf(exports.CodeWaits, device.ownerId), (_, state) =>
    state.storage.sql.exec("SELECT * FROM sign_ins ORDER BY first_at, host").toArray(),
  );

describe("POST /v1/sign-ins", () => {
  it("keeps the site, host, device and the service's own time, and answers 204", async () => {
    const device = await enrollOwner();
    const before = Date.now();
    const response = await post(device, report);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    const rows = await kept(device);
    expect(rows).toEqual([
      {
        device_id: device.deviceId,
        login,
        site: "bank.example",
        host: "login.bank.example",
        first_at: expect.any(Number),
        last_at: rows[0]!["first_at"],
        claimed_by: null,
      },
    ]);
    expect(rows[0]!["first_at"]).toBeGreaterThanOrEqual(before);
    expect(rows[0]!["first_at"]).toBeLessThanOrEqual(Date.now());
  });

  it("keeps the host of an origin with a port", async () => {
    const device = await enrollOwner();
    expect((await post(device, { ...report, origin: "https://bank.example:8443" })).status).toBe(
      204,
    );
    expect(await kept(device)).toMatchObject([{ site: "bank.example", host: "bank.example" }]);
  });

  it.each([
    "http://localhost:8080",
    "https://192.0.2.10",
    "https://[2001:db8::1]",
    "https://co.jp",
  ])("answers 204 for %s, which has no site, and keeps nothing", async (origin) => {
    const device = await enrollOwner();
    expect((await post(device, { version: 1, login, origin })).status).toBe(204);
    expect(await kept(device)).toEqual([]);
  });

  it.each<[string, unknown]>([
    ["no origin", { version: 1, login }],
    ["no login", { version: 1, origin: report.origin }],
    ["another version", { ...report, version: 2 }],
    ["a page's URL", { ...report, origin: "https://bank.example/login" }],
    ["an extra field", { ...report, url: "https://bank.example/login" }],
    ["a time of the device's", { ...report, signedInAt: 1 }],
    ["a list", [report]],
    ["no JSON", "{"],
  ])("answers 400 for %s and keeps nothing", async (_, body) => {
    const device = await enrollOwner();
    const response = await post(device, body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "bad_request" });
    expect(await kept(device)).toEqual([]);
  });

  it("answers 415 for a body that is not JSON", async () => {
    const device = await enrollOwner();
    expect((await post(device, report, { "Content-Type": "text/plain" })).status).toBe(415);
    expect(await kept(device)).toEqual([]);
  });

  it("answers 413 over 512 bytes", async () => {
    const device = await enrollOwner();
    const padded = (bytes: number) => JSON.stringify(report).padEnd(bytes, " ");
    const large = await post(device, padded(513));
    expect(large.status).toBe(413);
    expect(await large.json()).toEqual({ error: "payload_too_large" });
    expect(await kept(device)).toEqual([]);
    expect((await post(device, padded(512))).status).toBe(204);
  });

  it.each(["GET", "PUT", "PATCH", "DELETE"])("answers 405 for %s", async (method) => {
    const response = await api(await enrollOwner(), "/v1/sign-ins", { method });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("POST");
  });

  it("answers 401 without a device or with an unknown one", async () => {
    const device = await enrollOwner();
    expect((await post(undefined, report)).status).toBe(401);
    const unknown = { ...device, token: `pateat_device_${"A".repeat(43)}` };
    expect((await post(unknown, report)).status).toBe(401);
    expect(await kept(device)).toEqual([]);
  });

  it("keeps each owner's sign-ins apart, and one owner's devices' together", async () => {
    const device = await enrollOwner();
    const second = await addDevice(device.ownerId);
    const other = await enrollOwner();
    for (const by of [device, second, other])
      // oxlint-disable-next-line no-await-in-loop -- one report after the other
      expect((await post(by, report)).status).toBe(204);
    expect((await kept(device)).map((row) => row["device_id"]).toSorted()).toEqual(
      [device.deviceId, second.deviceId].toSorted(),
    );
    expect((await kept(other)).map((row) => row["device_id"])).toEqual([other.deviceId]);
  });
});
