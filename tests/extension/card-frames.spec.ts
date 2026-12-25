import { expect, test, type Page, type Worker } from "@playwright/test";
import { cardFrameFillRoles, type CardFrameRole } from "../../packages/contracts/src/index";
import { frameVouched } from "../../apps/extension/src/login/card-fill-frame";
import type { FrameArea } from "../../apps/extension/src/page/frame-covered";
import {
  createCardFrameReports,
  describeCardDocument,
  describeCardPage,
} from "../../apps/extension/src/login/card-form-describe";
import type { CardFrameState } from "../../apps/extension/src/login/card-form-state";
import { withLoginExtension } from "./login-fixture";
import { startRedirectHops, type RedirectHops } from "./sso-redirect-server";

// ADR 0035 amendment of 2026-12-18, in Chromium with the probe build's content scripts: the
// shape of Oracle Cloud's "Add payment method" (issue #1300). The top page of one origin
// holds a frame of its own origin, which holds a frame of the same site and another origin,
// which holds the card frame of a payment service of another site. Each document is served
// over https by a local server from its own host, so every frame of another origin runs in
// a process of its own. The worker's own describing, binding, roles and vouches run here,
// in the test, talking to the real content scripts through the extension's service worker;
// the card judgement is a synthetic one. The amendment of 2026-12-19 is checked here too:
// under a layer that draws nothing the browser cannot confirm the card frame visible, and
// the documents around it read where its inputs lie instead.

const CLOUD = "https://cloud.example.test";
const SHOP = "https://shop.example.test";
const PAY = "https://pay.other.test";
const ADS = "https://ads.other.test";
const hosts = [CLOUD, SHOP, PAY, ADS].map((origin) => new URL(origin).hostname);

const html = (body: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>Synthetic</title><body>${body}</body></html>`;
const frame = (src: string, attributes: string, size = "width: 600px; height: 420px") =>
  `<iframe src="${src}" ${attributes} style="${size}; border: 0; display: block"></iframe>`;

/** The pages of each synthetic host. */
function pages(url: URL): string | undefined {
  switch (`${url.origin}${url.pathname}`) {
    case `${CLOUD}/billing`:
      return html(
        `<h1>Add payment method</h1>${frame(`${CLOUD}/plugin`, `id="sandbox-maui-preact-container" title="Billing"`, "width: 680px; height: 560px")}`,
      );
    case `${CLOUD}/plugin`:
      return html(
        `<h2>Payment method</h2><p>Enter your credit card details</p>${frame(`${SHOP}/paymentservice`, `id="opayifrm" title="Payment"`, "width: 640px; height: 480px")}`,
      );
    case `${SHOP}/paymentservice`:
      return html(
        `<h2>Credit card</h2><p>Card details are entered with our payment provider</p>${frame(`${PAY}/card`, `id="card-frame" title="Secure card entry"`)}`,
      );
    case `${CLOUD}/ad`:
      return html(
        `<h1>Add payment method</h1>${frame(`${ADS}/banner`, `id="ad" title="Advertisement"`, "width: 680px; height: 480px")}`,
      );
    case `${ADS}/banner`:
      return html(`<p>Sponsored</p>${frame(`${PAY}/card`, `id="card-frame" title="Card"`)}`);
    case `${PAY}/card`:
      return html(`<form action="${PAY}/pay" method="post">
        <fieldset><legend>Card Type</legend>
          <label><input type="radio" name="cardType" value="visa"> Visa</label>
          <label><input type="radio" name="cardType" value="mc"> Mastercard</label>
        </fieldset>
        <label>Card Number <input id="number" name="cardNumber" type="text" autocomplete="cc-number"></label>
        <label>Exp Month <select id="month" name="expMonth" autocomplete="cc-exp-month">
          <option value="">Month</option><option value="01">01</option><option value="04">04</option><option value="12">12</option></select></label>
        <label>Exp Year <select id="year" name="expYear" autocomplete="cc-exp-year">
          <option value="">Year</option><option value="2030">2030</option><option value="2031">2031</option></select></label>
        <label>CVN <input id="cvn" name="cvn" type="text" maxlength="4" autocomplete="cc-csc"></label>
      </form>`);
    default:
      return undefined;
  }
}

type Sent = { tabId: number; frameId: number; documentId: string };
/** What of the extension's `chrome` the worker's side of these tests uses. */
type Sender = {
  tab?: { id?: number };
  frameId?: number;
  documentId?: string;
  url?: string;
  origin?: string;
};
type Chrome = {
  runtime: {
    onMessage: {
      addListener(
        listener: (message: unknown, sender: Sender, respond: (value: unknown) => void) => boolean,
      ): void;
    };
  };
  tabs: {
    sendMessage(
      tabId: number,
      message: unknown,
      options: { frameId: number; documentId?: string },
    ): Promise<unknown>;
    query(query: object): Promise<{ id?: number; url?: string }[]>;
  };
};

/**
 * The worker's sends and the frames' reports, through the extension's service worker. A
 * listener the test adds there keeps each `card.frame` report with its browser-given
 * sender, and each `card.fill.authorize`, and answers each `card.fill.authorize` with
 * `grant` before the worker's own fill, which runs no fill here, refuses it.
 */
async function bridge(worker: Worker) {
  await worker.evaluate(() => {
    const scope = globalThis as unknown as {
      chrome: Chrome;
      pateatCardReports?: { message: unknown; sender: Sender }[];
      pateatCardAsks?: unknown[];
      pateatCardGrant?: unknown;
    };
    scope.pateatCardReports = [];
    scope.pateatCardAsks = [];
    scope.chrome.runtime.onMessage.addListener((message, sender, respond) => {
      const data = (message as { data?: { type?: string } } | undefined)?.data;
      if (data?.type === "card.frame") scope.pateatCardReports!.push({ message: data, sender });
      if (data?.type === "card.fill.authorize") scope.pateatCardAsks!.push(data);
      if (data?.type === "card.fill.authorize" && scope.pateatCardGrant !== undefined)
        respond({ res: scope.pateatCardGrant });
      return false;
    });
  });
  const reports = createCardFrameReports();
  /** Every report the worker heard that `drain` took into `reports`, in order. */
  const taken: { message: unknown; sender: Sender }[] = [];
  /** Takes the reports the worker heard so far into `reports`. */
  const drain = async () => {
    const heard = await worker.evaluate(
      (from) =>
        (
          globalThis as unknown as {
            pateatCardReports: { message: unknown; sender: Sender }[];
          }
        ).pateatCardReports.slice(from),
      taken.length,
    );
    taken.push(...heard);
    for (const { message, sender } of heard) reports.report(message, sender as never);
  };
  /**
   * Sends one message to one document and answers its reply once the frames reported the
   * nonces it names, bounded: the top document is addressed by its frame alone.
   */
  const send = async (target: Sent, message: unknown) => {
    const answer = await worker.evaluate(
      ([to, sent]) =>
        (globalThis as unknown as { chrome: Chrome }).chrome.tabs
          .sendMessage(to.tabId, sent, {
            frameId: to.frameId,
            ...(to.frameId === 0 ? {} : { documentId: to.documentId }),
          })
          .catch(() => undefined),
      [target, message] as const,
    );
    const nonces = [
      ...((answer as { frames?: { nonce: string }[] } | undefined)?.frames ?? []).map(
        (shown) => shown.nonce,
      ),
      ...((answer as { nonce?: string } | undefined)?.nonce
        ? [(answer as { nonce: string }).nonce]
        : []),
    ];
    await expect
      .poll(
        async () => {
          await drain();
          return nonces.every((nonce) =>
            taken.some((report) => (report.message as { nonce: string }).nonce === nonce),
          );
        },
        { timeout: 3_000 },
      )
      .toBe(true)
      .catch(() => undefined);
    await drain();
    return answer;
  };
  const grant = (value: unknown) =>
    worker.evaluate((granted) => {
      (globalThis as unknown as { pateatCardGrant?: unknown }).pateatCardGrant = granted;
    }, value);
  /** Each `card.fill.authorize` the documents sent, in order. */
  const asks = () =>
    worker.evaluate(
      () => (globalThis as unknown as { pateatCardAsks: unknown[] }).pateatCardAsks,
    ) as Promise<{ area?: FrameArea }[]>;
  /**
   * The origins each report of `nonce` came with, once taken into `reports`. It reads what
   * `drain` took, not the worker's list again: a report that arrived between the two reads
   * would be counted here but missing from `reports`.
   */
  const reportedFrom = async (nonce: string) => {
    await drain();
    return taken
      .map(({ message }) => message as { nonce: string; origin: string })
      .filter((message) => message.nonce === nonce)
      .map((message) => message.origin);
  };
  return { reports, send, grant, asks, reportedFrom };
}

/** The tab ID of `page`, as the worker knows it. */
const tabOf = (worker: Worker, page: Page) =>
  worker.evaluate(
    async (url) =>
      (await (globalThis as unknown as { chrome: Chrome }).chrome.tabs.query({})).find(
        (tab) => tab.url === url,
      )!.id!,
    page.url(),
  );

/** The synthetic judgement: the role of each listed frame by its element's ID. */
const judge = (
  frames: readonly { id: string; elementId?: string | undefined }[],
  roles: Record<string, CardFrameRole>,
) =>
  frames.flatMap((shown) => {
    const role = roles[shown.elementId ?? ""];
    return role ? [{ frame: shown.id, role }] : [];
  });

async function withPages(run: (hops: RedirectHops) => Promise<void>) {
  const hops = await startRedirectHops(hosts);
  try {
    hops.serve((url) => {
      const body = pages(url);
      return body === undefined
        ? { status: 404, body: "<h1>Not found</h1>" }
        : { status: 200, body };
    });
    await run(hops);
  } finally {
    await hops.close();
  }
}

test("a payment frame inside a frame of the page's site is judged, vouched for and filled", async () => {
  await withPages(async (hops) => {
    await withLoginExtension(
      async (context, worker) => {
        const page = await context.newPage();
        await page.goto(`${CLOUD}/billing`);
        const card = page
          .frameLocator("#sandbox-maui-preact-container")
          .frameLocator("#opayifrm")
          .frameLocator("#card-frame");
        await expect(card.locator("#number")).toBeVisible();
        const tabId = await tabOf(worker, page);
        const { reports, send, grant } = await bridge(worker);
        const top = { tabId, frameId: 0, documentId: "top" };
        const described = await describeCardPage({ reports, send }, top, CLOUD);
        if (!described.ok) throw new Error(`Not described: ${described.reason}`);
        const { request, frames } = described.description;
        // The top page's frame of its own origin, the frame of the site inside it, and the
        // card frame inside that, which the frame of the site described and posted.
        expect(request.frames).toEqual([
          expect.objectContaining({
            id: "frame:1",
            origin: CLOUD,
            elementId: "sandbox-maui-preact-container",
          }),
          expect.objectContaining({
            id: "frame:2",
            origin: SHOP,
            elementId: "opayifrm",
            parent: "frame:1",
          }),
          expect.objectContaining({
            id: "frame:3",
            origin: PAY,
            elementId: "card-frame",
            parent: "frame:2",
            title: "Secure card entry",
            headings: ["Credit card"],
          }),
        ]);
        expect(frames[2]).toMatchObject({
          holder: { documentId: frames[1]!.documentId, id: "frame:1" },
        });
        // The one judgement of the page names the card frame the payment service's.
        const judged = judge(request.frames ?? [], { "card-frame": "payment-provider" });
        const roles = cardFrameFillRoles(CLOUD, frames, judged);
        expect(Object.fromEntries(roles)).toEqual({
          "frame:1": "same-site",
          "frame:2": "same-site",
          "frame:3": "payment-provider",
        });
        // The card frame's own description, judged on its own.
        const pay = frames[2]!;
        const own = await describeCardDocument({ reports, send }, { tabId, ...pay });
        if (!own.ok) throw new Error(`Card frame not described: ${own.reason}`);
        const byId = (id: string) =>
          own.description.request.observation.candidates.find(
            (candidate) => candidate.target.by === "id" && candidate.target.value === id,
          )!.target;
        const states: CardFrameState[] = frames.map((binding) => ({
          ...binding,
          role: roles.get(binding.id),
          fillable: true,
        })) as CardFrameState[];
        const entry = {
          document: "frame" as const,
          frameId: pay.frameId,
          documentId: pay.documentId,
          origin: PAY,
          path: own.description.request.observation.path,
          frame: pay.id,
          signature: "s",
          sends: 1,
          judgement: {
            outcome: "judged" as const,
            source: "call" as const,
            purpose: "payment" as const,
            meaning: "00000000",
            details: [],
          },
        };
        // The frame of the site vouches for the card frame's element, and the top page
        // for the frame of the site's.
        expect(
          await frameVouched(
            { reports, send },
            { tabId, top: "top", topOrigin: CLOUD, frames: states },
            entry,
            Date.now() + 5_000,
          ),
        ).toEqual({ ok: true });
        // The card frame's document fills its inputs with the values the worker grants.
        await grant({
          ok: true,
          values: [
            { kind: "text", value: "4111111111111111" },
            { kind: "text", value: "04", part: "month" },
            { kind: "text", value: "2031", part: "year" },
            { kind: "text", value: "123" },
          ],
        });
        const result = await send(
          { tabId, frameId: pay.frameId, documentId: pay.documentId },
          {
            version: 1,
            type: "card.fill.document",
            fillId: crypto.randomUUID(),
            origin: PAY,
            path: entry.path,
            expiresAt: Date.now() + 15_000,
            form: "payment",
            inputs: [
              { field: "card-number", target: byId("number") },
              { field: "card-expiry", part: "month", format: "mm", target: byId("month") },
              { field: "card-expiry", part: "year", format: "yyyy", target: byId("year") },
              { field: "card-code", target: byId("cvn") },
            ],
          },
        );
        expect(result).toEqual({ ok: true });
        await expect(card.locator("#number")).toHaveValue("4111111111111111");
        await expect(card.locator("#month")).toHaveValue("04");
        await expect(card.locator("#year")).toHaveValue("2031");
        await expect(card.locator("#cvn")).toHaveValue("123");
      },
      { args: hops.args },
    );
  });
});

test("a payment frame inside a frame of another site is never described, bound or filled", async () => {
  await withPages(async (hops) => {
    await withLoginExtension(
      async (context, worker) => {
        const page = await context.newPage();
        await page.goto(`${CLOUD}/ad`);
        const card = page.frameLocator("#ad").frameLocator("#card-frame");
        await expect(card.locator("#number")).toBeVisible();
        const tabId = await tabOf(worker, page);
        const { reports, send, reportedFrom } = await bridge(worker);
        const described = await describeCardPage(
          { reports, send },
          { tabId, frameId: 0, documentId: "top" },
          CLOUD,
        );
        if (!described.ok) throw new Error(`Not described: ${described.reason}`);
        // Only the advertisement's frame: the frame of another site is never asked for its
        // frame elements, so the payment frame inside it is never bound.
        expect(described.description.frames).toEqual([
          expect.objectContaining({ id: "frame:1", origin: ADS }),
        ]);
        expect(described.documents.size).toBe(0);
        // Even judged a payment service, the frame of another site decides: the payment
        // frame inside it, which no description holds, is never filled.
        const roles = cardFrameFillRoles(
          CLOUD,
          described.description.frames,
          judge(described.description.request.frames ?? [], { ad: "unrelated" }),
        );
        expect(Object.fromEntries(roles)).toEqual({ "frame:1": "unrelated" });
        // A nonce the top page posts the advertisement's frame and that its page posts on
        // to the frame inside it reaches that frame from the advertisement's origin, which
        // no description takes.
        const forwarded = crypto.randomUUID();
        await page
          .frameLocator("#ad")
          .locator("body")
          .evaluate((_body, top) => {
            // Passes on only what the top page posts, as an advertisement relaying the
            // page's nonce would.
            addEventListener("message", (event) => {
              if (event.origin !== top) return;
              document.querySelector("iframe")!.contentWindow!.postMessage(event.data, "*");
            });
          }, CLOUD);
        const watch = reports.watch(tabId, CLOUD);
        await page.evaluate((nonce) => {
          document
            .querySelector("iframe")!
            .contentWindow!.postMessage({ pateat: "card-frame", nonce }, "*");
        }, forwarded);
        await expect
          .poll(async () => (await reportedFrom(forwarded)).toSorted())
          .toEqual([ADS, CLOUD]);
        // Two frames reported it: the advertisement's from the top page, and the payment
        // frame from the advertisement. Only the first is posted from the top page's origin,
        // the only one a watch for it keeps.
        const [bound] = await watch.frames([forwarded], 0);
        watch.stop();
        expect(bound?.origin).toBe(ADS);
      },
      { args: hops.args },
    );
  });
});

/**
 * The Oracle-like page described, judged and bound as the worker does it, with the card
 * frame's own description: what a fill of the card frame needs.
 */
async function paymentPage(page: Page, worker: Worker) {
  const tabId = await tabOf(worker, page);
  const link = await bridge(worker);
  const { reports, send } = link;
  const described = await describeCardPage(
    { reports, send },
    { tabId, frameId: 0, documentId: "top" },
    CLOUD,
  );
  if (!described.ok) throw new Error(`Not described: ${described.reason}`);
  const { request, frames } = described.description;
  const roles = cardFrameFillRoles(
    CLOUD,
    frames,
    judge(request.frames ?? [], { "card-frame": "payment-provider" }),
  );
  const pay = frames[2]!;
  const own = await describeCardDocument({ reports, send }, { tabId, ...pay });
  if (!own.ok) throw new Error(`Card frame not described: ${own.reason}`);
  const byId = (id: string) =>
    own.description.request.observation.candidates.find(
      (candidate) => candidate.target.by === "id" && candidate.target.value === id,
    )!.target;
  const states = frames.map((binding) => ({
    ...binding,
    role: roles.get(binding.id),
    fillable: true,
  })) as CardFrameState[];
  const entry = {
    document: "frame" as const,
    frameId: pay.frameId,
    documentId: pay.documentId,
    origin: PAY,
    path: own.description.request.observation.path,
    frame: pay.id,
    signature: "s",
    sends: 1,
    judgement: {
      outcome: "judged" as const,
      source: "call" as const,
      purpose: "payment" as const,
      meaning: "00000000",
      details: [],
    },
  };
  const target = { tabId, frameId: pay.frameId, documentId: pay.documentId };
  /** The word of the documents around the card frame for its inputs at `area`. */
  const vouch = (area?: FrameArea) =>
    frameVouched(
      { reports, send },
      { tabId, top: "top", topOrigin: CLOUD, frames: states },
      entry,
      Date.now() + 5_000,
      area,
    );
  /** The worker's command to fill the card frame, answered once the frame did. */
  const fill = async () => {
    const fillId = crypto.randomUUID();
    const result = (await send(target, {
      version: 1,
      type: "card.fill.document",
      fillId,
      origin: PAY,
      path: entry.path,
      expiresAt: Date.now() + 15_000,
      form: "payment",
      inputs: [
        { field: "card-number", target: byId("number") },
        { field: "card-expiry", part: "month", format: "mm", target: byId("month") },
        { field: "card-expiry", part: "year", format: "yyyy", target: byId("year") },
        { field: "card-code", target: byId("cvn") },
      ],
    })) as { ok: boolean; area?: FrameArea };
    return { fillId, result };
  };
  const clear = (fillId: string) => send(target, { version: 1, type: "card.fill.clear", fillId });
  const values = {
    ok: true,
    values: [
      { kind: "text", value: "4111111111111111" },
      { kind: "text", value: "04", part: "month" },
      { kind: "text", value: "2031", part: "year" },
      { kind: "text", value: "123" },
    ],
  };
  return { ...link, vouch, fill, clear, values };
}

/** The card frame of the Oracle-like page, from the top page through its two frames. */
const cardFrame = (page: Page) =>
  page
    .frameLocator("#sandbox-maui-preact-container")
    .frameLocator("#opayifrm")
    .frameLocator("#card-frame");

/**
 * Lays over the whole top page a layer that draws nothing and lets clicks through, last
 * in its root element at the highest z-index, as the owner's Chrome reads every page
 * (#1300), and answers whether the browser's visibility tracking then still reads the
 * card frame's number input as visible.
 */
async function invisibleLayer(page: Page): Promise<boolean> {
  await page.evaluate(() => {
    const layer = document.createElement("div");
    layer.setAttribute(
      "style",
      "position: fixed; inset: 0; z-index: 2147483647; pointer-events: none",
    );
    document.documentElement.append(layer);
  });
  return cardFrame(page)
    .locator("#number")
    .evaluate(
      (input) =>
        new Promise<boolean>((resolve) => {
          const observer = new IntersectionObserver(
            ([entry]) => {
              observer.disconnect();
              resolve((entry as IntersectionObserverEntry & { isVisible: boolean }).isVisible);
            },
            { trackVisibility: true, delay: 100 } as IntersectionObserverInit,
          );
          observer.observe(input);
        }),
    );
}

/** Draws a white box over the card frame in the top page, now or once `cvn` is typed. */
async function coverCardFrame(page: Page, when: "now" | "typed") {
  const box = (await page
    .frameLocator("#sandbox-maui-preact-container")
    .frameLocator("#opayifrm")
    .locator("#card-frame")
    .boundingBox())!;
  await page.evaluate(
    ({ at, senders }) => {
      addEventListener("message", (event) => {
        // Only the top page itself or the card frame asks for the cover.
        if (!senders.includes(event.origin) || event.data !== "pateat-test-cover") return;
        const cover = document.createElement("div");
        cover.setAttribute(
          "style",
          `position: absolute; left: ${at.x + scrollX}px; top: ${at.y + scrollY}px; ` +
            `width: ${at.width}px; height: ${at.height}px; background: white; z-index: 1`,
        );
        document.body.append(cover);
      });
    },
    { at: box, senders: [CLOUD, PAY] },
  );
  const cvn = cardFrame(page).locator("#cvn");
  if (when === "now") await page.evaluate(() => postMessage("pateat-test-cover", "*"));
  // The card frame, of another site, tells the top page, which draws over it.
  else
    await cvn.evaluate((input) =>
      input.addEventListener("input", () => top!.postMessage("pateat-test-cover", "*"), {
        once: true,
      }),
    );
}

test("fills the payment frame the browser cannot confirm visible under a layer that draws nothing", async () => {
  await withPages(async (hops) => {
    await withLoginExtension(
      async (context, worker) => {
        const page = await context.newPage();
        await page.goto(`${CLOUD}/billing`);
        const card = cardFrame(page);
        await expect(card.locator("#number")).toBeVisible();
        const run = await paymentPage(page, worker);
        expect(await invisibleLayer(page)).toBe(false);
        await run.grant(run.values);
        const { result } = await run.fill();
        expect(result).toMatchObject({ ok: true, area: { boxes: expect.any(Array) } });
        // The frame asked with where its inputs lie, which each document around it reads
        // as uncovered, before the values and once they are typed.
        const [asked] = await run.asks();
        expect(asked?.area?.boxes.length).toBeGreaterThan(0);
        expect(await run.vouch(asked!.area)).toEqual({ ok: true });
        expect(await run.vouch(result.area)).toEqual({ ok: true });
        await expect(card.locator("#number")).toHaveValue("4111111111111111");
        await expect(card.locator("#cvn")).toHaveValue("123");
      },
      { args: hops.args },
    );
  });
});

test("gives the payment frame nothing when the top page draws over it", async () => {
  await withPages(async (hops) => {
    await withLoginExtension(
      async (context, worker) => {
        const page = await context.newPage();
        await page.goto(`${CLOUD}/billing`);
        const card = cardFrame(page);
        await expect(card.locator("#number")).toBeVisible();
        const run = await paymentPage(page, worker);
        expect(await invisibleLayer(page)).toBe(false);
        await coverCardFrame(page, "now");
        // No grant is set, so the worker's own fill, which runs none here, refuses the values
        // whatever covers the frame: this result does not show that the cover was found.
        const { result } = await run.fill();
        expect(result).toEqual({ ok: false, reason: "not-authorized" });
        const [asked] = await run.asks();
        // The vouch is what shows it: the top page, around the frames of its own origin and
        // the frame of its site, finds the cover over the card frame's inputs.
        expect(await run.vouch(asked!.area)).toEqual({
          ok: false,
          check: "covered",
          around: "top",
        });
        await expect(card.locator("#number")).toHaveValue("");
      },
      { args: hops.args },
    );
  });
});

test("takes the payment frame's values back when the top page covers it while they are typed", async () => {
  await withPages(async (hops) => {
    await withLoginExtension(
      async (context, worker) => {
        const page = await context.newPage();
        await page.goto(`${CLOUD}/billing`);
        const card = cardFrame(page);
        await expect(card.locator("#number")).toBeVisible();
        const run = await paymentPage(page, worker);
        expect(await invisibleLayer(page)).toBe(false);
        await coverCardFrame(page, "typed");
        await run.grant(run.values);
        const { fillId, result } = await run.fill();
        expect(result).toMatchObject({ ok: true, area: { boxes: expect.any(Array) } });
        // Read once the values are typed, the inputs are covered: the worker takes them back.
        expect(await run.vouch(result.area)).toEqual({
          ok: false,
          check: "covered",
          around: "top",
        });
        await run.clear(fillId);
        await expect(card.locator("#number")).toHaveValue("");
        await expect(card.locator("#month")).toHaveValue("");
        await expect(card.locator("#cvn")).toHaveValue("");
      },
      { args: hops.args },
    );
  });
});
