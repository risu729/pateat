import punycode from "punycode/punycode.js";
import { describe, expect, it } from "vitest";
import { unicodeHost } from "./unicode-host";

describe("unicodeHost", () => {
  it("decodes each Punycode label, as the browser encodes it back", () => {
    for (const host of ["münchen.de", "shop.例え.jp", "ドメイン名例.jp", "bücher.example.com"]) {
      const ascii = new URL(`https://${host}/`).hostname;
      expect(ascii).toContain("xn--");
      expect(unicodeHost(ascii)).toBe(host);
    }
  });

  it("keeps ASCII hosts and labels it cannot decode as they are", () => {
    expect(unicodeHost("shop.example.com")).toBe("shop.example.com");
    expect(unicodeHost("xn--.example")).toBe("xn--.example");
    expect(unicodeHost("xn--zz!!.example")).toBe("xn--zz!!.example");
    // A label that decodes to ASCII only is not an encoded name.
    expect(unicodeHost("xn--abc-.example")).toBe("xn--abc-.example");
  });

  it("keeps the ASCII host when the decoded name does not encode back to it", () => {
    // A full-width letter decodes, but the browser maps it to its ASCII letter.
    const mapped = `xn--${punycode.encode("ｍünchen")}.de`;
    expect(punycode.toUnicode(mapped)).toBe("ｍünchen.de");
    expect(new URL("https://ｍünchen.de/").hostname).not.toBe(mapped);
    expect(unicodeHost(mapped)).toBe(mapped);
  });

  it("keeps the ASCII host for a label that could pass for another name", () => {
    // Cyrillic "а" for Latin "a": "аpple.com".
    expect(punycode.toUnicode("xn--pple-43d.com")).toBe("аpple.com");
    expect(unicodeHost("xn--pple-43d.com")).toBe("xn--pple-43d.com");
    for (const host of ["пример.рф", "αβγ.gr", "shop-ёж.example", "münchen例.jp", "例え.ไทย例"]) {
      const ascii = new URL(`https://${host}/`).hostname;
      expect(unicodeHost(ascii), host).toBe(ascii);
    }
  });

  it("shows a name of one script, or of ASCII Latin with one CJK language's scripts", () => {
    expect(unicodeHost("xn--wgv71a119e.jp")).toBe("日本語.jp");
    for (const host of [
      "ドメイン名例.jp",
      "abcストア.jp",
      "東京ショップ.jp",
      "한국어도메인.kr",
      "abc한글.kr",
      "中文域名.cn",
      "ไทย.com",
      "bücher.example.com",
    ]) {
      const ascii = new URL(`https://${host}/`).hostname;
      expect(unicodeHost(ascii), host).toBe(host);
    }
  });
});
