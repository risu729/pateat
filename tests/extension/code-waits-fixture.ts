// A fake paired service's code waits (ADR 0092), for `startSyncService`'s `codeWaits`.
// Synthetic values only.

const base64url = (bytes: ArrayBuffer | Uint8Array) =>
  Buffer.from(new Uint8Array(bytes)).toString("base64url");
export type PublicJwk = { kty: string; crv: string; x: string; y: string };
/** Seals `value` to the wait's public key as the service does (ADR 0092, `sealValue`). */
export async function seal(publicKey: PublicJwk, waitId: string, value: unknown) {
  const ecdh = { name: "ECDH", namedCurve: "P-256" } as const;
  const { kty, crv, x, y } = publicKey;
  const recipient = await crypto.subtle.importKey("jwk", { kty, crv, x, y }, ecdh, true, []);
  const ephemeral = (await crypto.subtle.generateKey(ecdh, true, ["deriveBits"])) as CryptoKeyPair;
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: recipient },
    ephemeral.privateKey,
    256,
  );
  const material = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(waitId),
      info: new TextEncoder().encode("pateat code-wait v1"),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(value)),
  );
  const epk = (await crypto.subtle.exportKey("jwk", ephemeral.publicKey)) as JsonWebKey;
  return {
    epk: { kty: "EC", crv: "P-256", x: epk.x, y: epk.y },
    iv: base64url(iv),
    ciphertext: base64url(ciphertext),
  };
}

/**
 * A fake service's code waits: registers each wait and answers its held request with the
 * synthetic `code`, sealed to its key, as mail from the site's own domain would bring it.
 * With `hold`, no code comes: each held request is answered only once its wait is removed.
 */
export function fakeCodeWaits({ code, hold = false }: { code: string; hold?: boolean }) {
  const seen: { method: string; path: string; site?: string; channel?: string }[] = [];
  const keys = new Map<string, PublicJwk>();
  const held = new Map<string, PromiseWithResolvers<void>>();
  const handle = async ({
    method,
    path,
    body,
  }: {
    method: string;
    path: string;
    body: string | null;
  }) => {
    if (method === "POST" && path === "/v1/code-waits") {
      const request = JSON.parse(body ?? "{}") as {
        site: string;
        channel: string;
        publicKey: PublicJwk;
      };
      seen.push({ method, path, site: request.site, channel: request.channel });
      const id = crypto.randomUUID();
      keys.set(id, request.publicKey);
      return { status: 201, body: { id, expires: Date.now() + 10 * 60_000 } };
    }
    seen.push({ method, path });
    const [, id, action] = /^\/v1\/code-waits\/([^/]+)(?:\/(ack))?$/u.exec(path) ?? [];
    const key = id ? keys.get(id) : undefined;
    if (!id || !key) return { status: 404, body: { error: "not-found" } };
    if (method === "GET" && hold) {
      const removed = held.get(id) ?? Promise.withResolvers<void>();
      held.set(id, removed);
      await removed.promise;
      return { status: 404, body: { error: "not-found" } };
    }
    if (method === "GET")
      return {
        status: 200,
        body: {
          status: "ready",
          value: await seal(key, id, {
            kind: "code",
            value: code,
            recipient: "person@example.com",
            sender: "mail.example.test",
            channel: "email",
            via: "site",
          }),
        },
      };
    keys.delete(id);
    held.get(id)?.resolve();
    if (method === "DELETE") return { status: 200, body: { given: false } };
    return { status: action === "ack" ? 204 : 405 };
  };
  return { seen, handle };
}
