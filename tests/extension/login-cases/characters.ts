import { SECURITY_CODE } from "../characters-fixture";
import type { LoginCaseContext } from "./context";

const PASSWORD = "Pateat-synthetic-only!";

/** The page's positions of each group and what each input holds, read from its headings. */
const filled = () =>
  ["pw", "code"].map((group) =>
    [1, 2, 3].map((at) => {
      const control = document.getElementById(`${group}${at}`) as
        | HTMLInputElement
        | HTMLSelectElement;
      const heading = control.closest("div")!.parentElement!.firstElementChild!.textContent!;
      return { position: Number.parseInt(heading, 10), value: control.value };
    }),
  );

/** A secret's chosen characters (ADR 0091), on the synthetic `/characters` page. */
export function registerCharacters({
  test,
  expect,
  logs,
  withLoginExtension,
  startLoginFixture,
  send,
  configure,
  clicks,
}: Pick<
  LoginCaseContext,
  | "test"
  | "expect"
  | "logs"
  | "withLoginExtension"
  | "startLoginFixture"
  | "send"
  | "configure"
  | "clicks"
>): void {
  for (const [kind, query] of [
    ["inputs", ""],
    ["selects", "&select"],
  ] as const) {
    test(`types only the characters at the positions the page names, in ${kind}, and clicks Log on once (ADR 0091)`, async () => {
      const fixture = await startLoginFixture();
      try {
        await withLoginExtension(async (context, _worker, id) => {
          const options = await context.newPage();
          await configure(options, id, fixture.origin);
          // Two visits whose seeds draw other positions; each gets its own characters.
          const asked: number[][][] = [];
          /* eslint-disable no-await-in-loop */
          for (const seed of [1, 2]) {
            const page = await context.newPage();
            await page.goto(`${fixture.origin}/characters?seed=${seed}${query}`);
            await expect(page.locator("#authenticated")).toBeVisible();
            expect(await clicks(page)).toBe(1);
            const [password, code] = await page.evaluate(filled);
            expect(password!.map((entry) => entry.value)).toEqual(
              password!.map((entry) => [...PASSWORD][entry.position - 1]),
            );
            expect(code!.map((entry) => entry.value)).toEqual(
              code!.map((entry) => [...SECURITY_CODE][entry.position - 1]),
            );
            asked.push([password!, code!].map((group) => group.map((entry) => entry.position)));
            const status = JSON.stringify(
              await send(options, { version: 1, type: "login.probe.status" }),
            );
            expect(status).toContain('"recipeId":"demo-characters"');
            expect(status).not.toContain(PASSWORD);
            expect(status).not.toContain(SECURITY_CODE);
            await page.close();
          }
          /* eslint-enable no-await-in-loop */
          expect(asked[0]).not.toEqual(asked[1]);
        });
      } finally {
        await fixture.close();
      }
    });
  }

  test("types the 1st, 2nd and 3rd characters when a visit asks for them (ADR 0091)", async () => {
    const fixture = await startLoginFixture();
    try {
      await withLoginExtension(async (context, _worker, id) => {
        const options = await context.newPage();
        await configure(options, id, fixture.origin);
        const page = await context.newPage();
        await page.goto(`${fixture.origin}/characters?first`);
        await expect(page.locator("#authenticated")).toBeVisible();
        expect(await clicks(page)).toBe(1);
        const [password] = await page.evaluate(filled);
        expect(password).toEqual(
          [1, 2, 3].map((position) => ({ position, value: [...PASSWORD][position - 1] })),
        );
      });
    } finally {
      await fixture.close();
    }
  });

  test("a position past the secret's end fills nothing and clicks nothing (ADR 0091)", async () => {
    const fixture = await startLoginFixture();
    try {
      await withLoginExtension(async (context, worker, id) => {
        const options = await context.newPage();
        await configure(options, id, fixture.origin);
        const page = await context.newPage();
        await page.goto(`${fixture.origin}/characters?past`);
        await expect
          .poll(async () =>
            JSON.stringify(await send(options, { version: 1, type: "login.probe.status" })),
          )
          .toContain('"outcome":"value-mismatch"');
        // The fixed cause alone is logged, never a position, length or character.
        const attempts = await logs(worker, "login.attempt");
        expect(attempts.map((entry) => entry["cause"])).toEqual(["characters-refused"]);
        expect(JSON.stringify(attempts)).not.toContain(SECURITY_CODE);
        // The attempt ended before its click.
        expect(await clicks(page)).toBe(0);
        const groups = await page.evaluate(filled);
        expect(groups.flat().map((entry) => entry.value)).toEqual(Array(6).fill(""));
      });
    } finally {
      await fixture.close();
    }
  });
}
