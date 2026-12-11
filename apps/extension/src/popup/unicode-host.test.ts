import punycode from "punycode/punycode.js";
import { describe, expect, it } from "vitest";
import { unicodeHost } from "./unicode-host";

describe("unicodeHost", () => {
  it("decodes each Punycode label, as the browser encodes it back", () => {
    for (const host of ["お名前.com", "shop.例え.jp", "ドメイン名例.jp", "楽天.jp"]) {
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
    const mapped = `xn--${punycode.encode("ｍ例え")}.jp`;
    expect(punycode.toUnicode(mapped)).toBe("ｍ例え.jp");
    expect(new URL("https://ｍ例え.jp/").hostname).not.toBe(mapped);
    expect(unicodeHost(mapped)).toBe(mapped);
  });

  it("keeps the ASCII host for a label that could pass for another name", () => {
    // Cyrillic "а" for Latin "a": "аpple.com".
    expect(punycode.toUnicode("xn--pple-43d.com")).toBe("аpple.com");
    expect(unicodeHost("xn--pple-43d.com")).toBe("xn--pple-43d.com");
    for (const host of [
      // Non-ASCII Latin letters: a dotless "ı", a Latin alpha, accented letters.
      "gıthub.com",
      "pɑypal.com",
      "münchen.de",
      "bücher.example.com",
      // A combining mark the browser cannot compose.
      "stripe̸.com",
      "カ゚.jp",
      // Lisu, Cyrillic, Greek, Thai and other scripts, alone or mixed.
      "ꓮꓑꓑꓡꓰ.com",
      "пример.рф",
      "αβγ.gr",
      "ไทย.com",
      "shop-ёж.example",
      "münchen例.jp",
      "例え.ไทย例",
      // Scripts of two CJK languages, and a prolonged sound mark after no kana.
      "한국ストア.jp",
      "abcー.jp",
      "〆切.jp",
    ]) {
      const ascii = new URL(`https://${host}/`).hostname;
      expect(ascii, host).toContain("xn--");
      expect(unicodeHost(ascii), host).toBe(ascii);
    }
  });

  it("shows a name of ASCII letters with one CJK language's scripts", () => {
    expect(unicodeHost("xn--wgv71a119e.jp")).toBe("日本語.jp");
    for (const host of [
      "お名前.com",
      "楽天.jp",
      "ヤフー.jp",
      "さくらインターネット.jp",
      "ドメイン名例.jp",
      "abcストア.jp",
      "東京ショップ.jp",
      "阪急々.jp",
      "が.jp",
      "한국어도메인.kr",
      "abc한글.kr",
      "中文域名.cn",
      "ㄅㄆ中文.tw",
    ]) {
      const ascii = new URL(`https://${host}/`).hostname;
      expect(unicodeHost(ascii), host).toBe(host);
    }
  });
});
