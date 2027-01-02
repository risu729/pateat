import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { FumiOffer as FumiOfferClass } from "../src/fumi/entrypoint";
import {
  fakes,
  fumiOwner,
  offer,
  opened,
  receipt,
  register,
  rehash,
  request,
  result,
  statusOf,
  useFakeModels,
  without,
  type Dropped,
} from "./fumi-harness";

// fumi's offers without `requestSha256`, `manifestSha256`, `attempt` and the caller's token
// (risu729/fumi#814; ADR 0092, amendment of 2027-01-02), and offers fumi stored before its
// deploy and sends again after it. Synthetic mail of example domains only.

useFakeModels();

describe("FumiOffer: a fumi of risu729/fumi#814", () => {
  /** fumi's answer to a request that carries no `requestSha256`. */
  const simple = (operationId: string, value: string) => ({
    schemaVersion: 1,
    operationId,
    result: value,
  });

  it("takes an offer without digest, manifest hash, attempt or token", async () => {
    const device = await fumiOwner();
    const wait = await register(device, { codeLength: 6 });
    const body = without(await request());
    const { operationId } = body as { operationId: string };
    expect(await receipt({ schemaVersion: 1, operationId })).toEqual(
      simple(operationId, "not_found"),
    );
    // Vitest counts a rejection on the binding's far side as unhandled, so this calls the
    // class: with no token, as any caller of the binding may.
    const direct = new FumiOfferClass(createExecutionContext(), env);
    expect(await direct.offer(body)).toEqual(simple(operationId, "handled"));
    expect(await opened(device, wait)).toMatchObject({ value: "482913" });
    expect(await direct.offer(body)).toEqual(simple(operationId, "handled"));
    expect(await direct.receipt({ schemaVersion: 1, operationId })).toEqual(
      simple(operationId, "handled"),
    );
    // The same operation with another body is refused.
    const other = without(await request({ text: "Your sign-in code is 111111." }, { operationId }));
    expect(await offer(other)).toEqual(simple(operationId, "rejected"));
  });

  it.each<readonly Dropped[]>([["requestSha256"], ["manifestSha256"], ["attempt"]])(
    "takes an offer without %s alone",
    async (dropped) => {
      const device = await fumiOwner();
      const wait = await register(device, { codeLength: 6 });
      // fumi's digest, where it still sends one, covers what it sends.
      const rehashed = await rehash(without(await request(), [dropped]));
      const body = dropped === "requestSha256" ? without(rehashed, [dropped]) : rehashed;
      expect(await offer(body)).toMatchObject({ result: "handled" });
      expect(await opened(device, wait)).toMatchObject({ value: "482913" });
    },
  );

  it("answers an offer stored before fumi's deploy, sent again without its digest and attempt", async () => {
    const device = await fumiOwner();
    await register(device);
    const body = await request();
    expect(await offer(body)).toEqual(result(body, "handled"));
    // fumi's stored body keeps its manifest hash; its digest is the one fumi sent before.
    const again = without(body, ["requestSha256", "attempt"]);
    expect(await offer(again)).toEqual(simple(body.operationId, "handled"));
    expect(await receipt({ schemaVersion: 1, operationId: body.operationId })).toEqual(
      simple(body.operationId, "handled"),
    );
    expect(await receipt(statusOf(body))).toEqual(result(body, "handled"));
  });

  it.each(["2.0.0-beta+1", "", "a version fumi never sent before"])(
    "refuses no offer for its manifestVersion %j",
    async (manifestVersion) => {
      const device = await fumiOwner();
      await register(device);
      const body = { ...without(await request()), manifestVersion };
      expect(await offer(body)).toMatchObject({ result: "handled" });
    },
  );

  it("asks the model within fumi's five seconds when an offer carries no attempt", async () => {
    const device = await fumiOwner();
    const wait = await register(device, { site: "claude.ai", title: "Claude" });
    const body = without(
      await request({
        from: "Anthropic <no-reply@anthropic.com>",
        subject: "Your Claude sign-in code is 482913",
        text: "Enter this code to sign in to Claude: 482913",
        authenticatedDomain: "anthropic.com",
      }),
    );
    expect(await offer(body)).toMatchObject({ result: "handled" });
    expect(await opened(device, wait)).toMatchObject({ value: "482913", via: "model" });
    expect(fakes.runs).toHaveLength(1);
  });
});
