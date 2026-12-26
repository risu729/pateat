import { describe, expect, it, vi } from "vitest";
import { createDefaultSettings } from "@pateat/contracts";
import { setAccountPolicy } from "./__fixtures__/policy";
import { connection, itemId, secondId } from "./__fixtures__/recludat";
import { createAgentAccounts, everyNamedUsable, type AgentNotice } from "./managed-accounts";

const notice: AgentNotice = {
  site: "login.example",
  state: "choose_account",
  accounts: [{ id: itemId, name: "Synthetic login", username: "synthetic-user" }],
};

function answering(respond: (body: { op: string }) => unknown) {
  const bodies: unknown[] = [];
  const send = vi.fn<typeof fetch>(async (_input, init) => {
    const body = JSON.parse(init!.body as string);
    bodies.push(body);
    const reply = await respond(body);
    return reply instanceof Response ? reply : Response.json(reply);
  });
  return { bodies, send, agent: createAgentAccounts(send) };
}

describe("the accounts an agent names for its browser", () => {
  it("asks the browser's host on its private name, without a credential", async () => {
    const { bodies, send, agent } = answering(() => ({ accounts: [itemId, secondId] }));
    expect(await agent.named()).toEqual([itemId, secondId]);
    expect(bodies).toEqual([{ op: "accounts" }]);
    expect(send).toHaveBeenCalledWith("http://pateat.invalid/vault", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"op":"accounts"}',
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: expect.any(AbortSignal),
    });
  });

  it("takes no card or identity for an account an agent may name", () => {
    const item = (id: string, fieldId: string) => ({
      id,
      label: "Synthetic",
      allowedOrigins: [],
      groupIds: [],
      fields: [{ id: fieldId, label: fieldId, name: null, kind: "text" as const }],
    });
    const items = [item(itemId, "login.username"), item(secondId, "card.number")];
    const catalog = { connections: [{ ...connection, id: "primary", items, groups: [] }] };
    const settings = setAccountPolicy(createDefaultSettings(catalog), connection);
    expect(everyNamedUsable(settings, catalog, [itemId])).toBe(true);
    expect(everyNamedUsable(settings, catalog, [secondId])).toBe(false);
    expect(everyNamedUsable(settings, catalog, [itemId, secondId])).toBe(false);
  });

  it.each([
    ["an error", () => new Response(null, { status: 503 })],
    ["no list", () => ({})],
    ["another field", () => ({ accounts: [], more: 1 })],
    ["no ID", () => ({ accounts: ["synthetic secret"] })],
    ["too many", () => ({ accounts: Array.from({ length: 21 }, () => itemId) })],
    ["no JSON", () => new Response("synthetic secret")],
  ])("takes %s for no answer and quotes none of it", async (_name, reply) => {
    const { agent } = answering(reply);
    await expect(agent.named()).rejects.toThrow(/^unavailable$/);
  });

  it("sends a tab's messages in order, and a failed one again until a newer one comes", async () => {
    vi.useFakeTimers();
    try {
      let refused = 1;
      const { bodies, agent } = answering(() =>
        refused-- > 0 ? new Response(null, { status: 503 }) : {},
      );
      const offered = { op: "notice", tab: 7, named: [secondId], notice };
      const withdrawn = { op: "notice", tab: 7, notice: null };
      const told = agent.tell(7, notice, [secondId]);
      await vi.advanceTimersByTimeAsync(1_000);
      await told;
      expect(bodies).toEqual([offered, offered]);

      refused = 1;
      const replaced = agent.tell(7, notice, [secondId]);
      await vi.advanceTimersByTimeAsync(0);
      await agent.tell(7, undefined);
      await replaced;
      expect(bodies).toEqual([offered, offered, offered, withdrawn]);

      refused = 9;
      const lost = expect(agent.tell(7, undefined)).rejects.toThrow("unavailable");
      await vi.advanceTimersByTimeAsync(6_000);
      await lost;
      expect(bodies).toHaveLength(7);
    } finally {
      vi.useRealTimers();
    }
  });
});
