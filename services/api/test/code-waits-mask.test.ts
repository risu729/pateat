import { describe, expect, it } from "vitest";
import { maskSource } from "../src/code-waits/mask";

// What the model check of ADR 0092 (Matching, step 4) and a learned keyword (step 3) read of
// a source: synthetic texts, codes and links only.

describe("masking a source", () => {
  it("masks fumi's code as written and typed, its digits however split, and every URL", () => {
    const masked = maskSource(
      "Code L-236213, or 236 213, or 2-3-6-2-1-3; see https://example.com/a?c=236213 and www.example.com/b. Order 4410.",
      {
        codes: [{ value: "236213", display: "L-236213" }],
        links: [{ url: "https://example.com/a?c=236213" }],
      },
    );
    expect(masked).toBe("Code [code], or [code], or [code]; see [link] and [link] Order 4410.");
  });

  const none = { codes: [], links: [] };
  it.each([
    ["a host with a path", "Open example.com/magic/abcdefghijklmnop1234 now.", "Open [link] now."],
    ["a host with a query", "Go to sub.example.co.jp?t=abc123 now.", "Go to [link] now."],
    ["a host with a port", "Go to example.com:8443/x now.", "Go to [link] now."],
    [
      "parentheses inside a URL",
      "See https://example.com/wiki/A_(b)/c?d=(e) now.",
      "See [link] now.",
    ],
    ["a URL in parentheses", "(see https://example.com/a)", "(see [link])"],
  ])("masks %s as a link", (_, text, expected) => {
    expect(maskSource(text, none)).toBe(expected);
  });

  it("leaves bare host names and addresses, which the model needs", () => {
    const text = "Mail from no-reply@mail.example.com about example.com.";
    expect(maskSource(text, none)).toBe(text);
  });

  it("masks fumi's link however the text escapes or percent-codes it", () => {
    const url = "https://example.com/a?b=1&c=%E3%81%82";
    const links = [{ url }];
    for (const written of [
      url,
      "https://example.com/a?b=1&amp;c=%E3%81%82",
      "https://example.com/a?b=1&c=あ",
      "https://example.com/a?b=1&amp;c=あ",
    ])
      expect(maskSource(`[${written}]`, { codes: [], links })).toBe("[[link]]");
  });

  it("masks a letter code ignoring case, however split", () => {
    const codes = [{ value: "VXN4Y67L", display: "VXN4-Y67L" }];
    expect(
      maskSource("Code VXN4-Y67L, vxn4y67l, VXN4 Y67L or ＶＸＮ４Ｙ６７Ｌ.", { codes, links: [] }),
    ).toBe("Code [code], [code], [code] or [code].");
  });

  it("masks a code of letter groups however written", () => {
    const codes = [{ value: "ABC-D1E", display: "ABC-D1E" }];
    expect(maskSource("Code ABC-D1E, abcd1e or ABC D1E.", { codes, links: [] })).toBe(
      "Code [code], [code] or [code].",
    );
  });

  it("masks a code in full-width digits, and in a sender", () => {
    const codes = [{ value: "482913", display: "482913" }];
    expect(maskSource("４８２　９１３", { codes, links: [] })).toBe("[code]");
    expect(maskSource("SMS 482913", { codes, links: [] })).toBe("SMS [code]");
  });
});
