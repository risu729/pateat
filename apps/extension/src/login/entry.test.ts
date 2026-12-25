import { describe, expect, it } from "vitest";
import { domainKey } from "@risu729/recludat-provider";
import { linkRefusal, namedHosts, returnTarget, type OnSite } from "./entry";

// Synthetic sites only. The worker compares registrable domains; here the site is every
// host under `pixiv.example`.
const onSite: OnSite = (url) =>
  url.hostname === "pixiv.example" || url.hostname.endsWith(".pixiv.example");
const page = (query: string, path = "/en/") => new URL(`https://www.pixiv.example${path}${query}`);

describe("the URLs a page's query values name (ADR 0031)", () => {
  it("does not read a word, which resolves to a path of the page", () => {
    expect(returnTarget(page("?lang=en&next=bookmarks"), onSite)).toBeUndefined();
  });

  it.each([
    ["a scheme-relative URL", "//evil.example/bookmarks"],
    ["a backslash after the slash", "/\\evil.example/bookmarks"],
    ["a tab between the slashes", "/\t/evil.example/bookmarks"],
    ["an absolute URL on another site", "https://evil.example/bookmarks"],
    ["an absolute URL whose host only ends with the site's name", "https://evilpixiv.example/x"],
  ])("lets the URL parser decide where %s leads", (_label, value) => {
    const url = page(`?return_to=${encodeURIComponent(value)}`);
    expect(returnTarget(url, onSite)).toBeUndefined();
  });
});

describe("the page of its site a URL names to return to (ADR 0031)", () => {
  it.each([
    ["a relative path on the site", "?return_to=%2Fbookmark_new_illust.php", "path"],
    [
      "an absolute URL on another host of the site",
      "?return_to=https://accounts.pixiv.example/settings",
      "path",
    ],
    ["a scheme-relative URL on the site", "?return_to=%2F%2Faccounts.pixiv.example%2Fx", "path"],
    ["several values, one of them a return path", "?lang=en&return_to=%2Fbookmarks", "path"],
    ["no query value", "", undefined],
    ["the top page as an absolute URL", "?ru=https://www.pixiv.example/", "top"],
    ["the top page of another host of the site", "?ru=https://pixiv.example", "top"],
    ["the top page with a query of its own", "?ru=https://www.pixiv.example/%3Flang%3Den", "top"],
    ["another path beside the top page", "?ru=https://pixiv.example/&next=%2Fx", "path"],
    ["the top page as a path", "?return_to=%2F", undefined],
    ["the top page as a scheme-relative URL", "?return_to=%2F%2Fpixiv.example%2F", undefined],
    ["the top page by one reading only", "?ru=https:pixiv.example/", undefined],
    ["another site's top page", "?ru=https://evil.example/", undefined],
    ["an `http:` URL of the top page", "?ru=http://www.pixiv.example/", undefined],
    ["the page's own path", "?return_to=%2Fen%2F", undefined],
    ["an `http:` URL on the site", "?return_to=http://www.pixiv.example/bookmarks", undefined],
    ["a `javascript:` URL", "?return_to=javascript:alert(1)", undefined],
    ["an unparsable absolute value", "?return_to=https://", undefined],
  ])("%s: %s", (_label, query, expected) => {
    expect(returnTarget(page(query), onSite)).toBe(expected);
  });

  it("names nothing on the bare top page, where a logout may land", () => {
    for (const query of ["", "?ru=https://www.pixiv.example/", "?return_to=%2F"])
      expect(returnTarget(page(query, "/"), onSite)).toBeUndefined();
  });
});

describe("whether a link may be pressed as an entry (ADR 0031)", () => {
  it.each([
    ["a link on the page's host", "https://www.pixiv.example/login", undefined],
    [
      "a link on another host of the site",
      "https://accounts.pixiv.example/login?lang=en",
      undefined,
    ],
    [
      "a link naming a return path",
      "https://accounts.pixiv.example/login?return_to=%2Fx",
      undefined,
    ],
    ["an `http:` link", "http://www.pixiv.example/login", "link-not-https"],
    ["a link to another site", "https://evil.example/login", "link-off-site"],
    [
      "a link whose query names another site",
      "https://www.pixiv.example/login?next=https://evil.example/",
      "link-query-off-site",
    ],
    [
      "a link whose query names another site scheme-relative",
      "https://www.pixiv.example/login?next=%2F%2Fevil.example%2F",
      "link-query-off-site",
    ],
    [
      "a link whose query names another site after a backslash",
      "https://www.pixiv.example/login?next=%2F%5Cevil.example%2F",
      "link-query-off-site",
    ],
  ])("%s", (_label, href, refusal) => {
    expect(linkRefusal(new URL(href), onSite)).toBe(refusal);
  });

  it("takes an `http:` link or return path only from an `http:` page (ADR 0050)", () => {
    const http = new URL("http://www.pixiv.example/en/?return_to=http://www.pixiv.example/x");
    const href = new URL("http://accounts.pixiv.example/login");
    expect(linkRefusal(href, onSite, http)).toBeUndefined();
    expect(linkRefusal(new URL("https://www.pixiv.example/login"), onSite, http)).toBeUndefined();
    expect(linkRefusal(href, onSite, page(""))).toBe("link-not-https");
    expect(returnTarget(http, onSite)).toBe("path");
    expect(returnTarget(page("?return_to=http://www.pixiv.example/x"), onSite)).toBeUndefined();
  });
});

describe("the hosts a page names", () => {
  it("lists the page's query hosts and each link's host and query hosts once, up to the limit", () => {
    const links = [
      new URL("https://accounts.pixiv.example/login?next=https://evil.example/"),
      new URL("https://www.pixiv.example/about"),
      new URL("https://other.example/"),
    ];
    expect(namedHosts(page("?return_to=%2Fbookmarks"), links, 10)).toEqual([
      "www.pixiv.example",
      "accounts.pixiv.example",
      "evil.example",
      "other.example",
    ]);
    expect(namedHosts(page(""), links, 2)).toEqual(["accounts.pixiv.example", "evil.example"]);
  });
});

describe("query values and links compared by registrable domain (ADR 0031)", () => {
  // As the worker compares them: Bitwarden's Domain match key of the page and of each URL.
  const sameSiteAs =
    (url: URL): OnSite =>
    (other) => {
      const site = domainKey(url);
      return site !== undefined && domainKey(other) === site;
    };
  const names = (url: string) => returnTarget(new URL(url), sameSiteAs(new URL(url)));
  const top = "https://www.pixiv.example/en/";
  const refusal = (href: string, at = top) => linkRefusal(new URL(href), sameSiteAs(new URL(at)));

  it.each([
    ["a scheme in capitals", "?return_to=HTTPS%3A%2F%2Faccounts.pixiv.example%2Fsettings", "path"],
    ["a host in capitals", "?return_to=https%3A%2F%2FACCOUNTS.PIXIV.EXAMPLE%2Fsettings", "path"],
    [
      "a port on another host of the site",
      "?return_to=https://accounts.pixiv.example:8443/x",
      "path",
    ],
    [
      "a full-width host the parser folds to the site",
      "?return_to=https://www.ｐｉｘｉｖ.example/x",
      "path",
    ],
    ["an `http:` scheme in capitals", "?return_to=HTTP%3A%2F%2Fwww.pixiv.example%2Fx", undefined],
    [
      "userinfo that names the site",
      "?return_to=https://www.pixiv.example@evil.example/x",
      undefined,
    ],
    [
      "userinfo after a backslash",
      "?return_to=https%3A%2F%2Fevil.example%5C%40www.pixiv.example%2Fx",
      undefined,
    ],
    ["a look-alike host with an accent", "?return_to=https://www.pixív.example/x", undefined],
    ["a look-alike host in punycode", "?return_to=https://www.xn--pixv-xpa.example/x", undefined],
    [
      "the site's name as a subdomain",
      "?return_to=https://pixiv.example.evil.example/x",
      undefined,
    ],
    [
      "the site's name in another site's path",
      "?return_to=https://evil.example/pixiv.example",
      undefined,
    ],
    ["a doubly encoded scheme-relative URL", "?return_to=%252F%252Fevil.example%252Fx", undefined],
    ["two slashes and nothing else", "?return_to=%2F%2F", undefined],
    ["the top page with a query", "?return_to=%2F%3Fnext%3Dbookmarks", undefined],
    ["the top page after a dot segment", "?return_to=%2F.", undefined],
    ["the page's own path after a dot segment", "?return_to=%2F.%2Fen%2F", undefined],
    ["the page's own path with a fragment", "?return_to=%2Fen%2F%23top", undefined],
    [
      "another site first, then a return path",
      "?return_to=%2F%2Fevil.example%2Fx&next=%2Fx",
      "path",
    ],
    ["the same parameter twice, the second a return path", "?return_to=%2F&return_to=%2Fx", "path"],
    ["only the top page and the page's own path", "?return_to=%2F&next=%2Fen%2F", undefined],
  ])("a page naming %s: %s", (_label, query, expected) => {
    expect(names(`${top}${query}`)).toBe(expected);
  });

  it("compares hosts under a private suffix and IP addresses as separate sites", () => {
    expect(names("https://alice.github.io/en/?return_to=https://bob.github.io/x")).toBeUndefined();
    expect(names("https://alice.github.io/en/?return_to=%2Fx")).toBe("path");
    expect(names("https://192.0.2.1/en/?return_to=https://192.0.2.2/x")).toBeUndefined();
    expect(names("https://192.0.2.1/en/?return_to=%2Fx")).toBe("path");
  });

  it.each([
    ["a host and scheme in capitals", "HTTPS://ACCOUNTS.PIXIV.EXAMPLE/login", undefined],
    ["a port on the site", "https://accounts.pixiv.example:8443/login", undefined],
    [
      "userinfo that names the site",
      "https://www.pixiv.example@evil.example/login",
      "link-off-site",
    ],
    ["a look-alike host", "https://accounts.pixív.example/login", "link-off-site"],
    [
      "a query naming another site in capitals",
      "https://www.pixiv.example/login?next=HTTPS%3A%2F%2Fevil.example%2F",
      "link-query-off-site",
    ],
    [
      "a query naming another site through userinfo",
      "https://www.pixiv.example/login?next=https%3A%2F%2Fwww.pixiv.example%40evil.example%2F",
      "link-query-off-site",
    ],
    [
      "a query naming another site after a tab",
      "https://www.pixiv.example/login?next=%2F%09%2Fevil.example%2F",
      "link-query-off-site",
    ],
    [
      "a second value of the same parameter naming another site",
      "https://www.pixiv.example/login?next=%2Fbookmarks&next=%2F%2Fevil.example%2F",
      "link-query-off-site",
    ],
    [
      "a query naming a private-suffix neighbour",
      "https://alice.github.io/login?next=https%3A%2F%2Fbob.github.io%2F",
      "link-query-off-site",
    ],
  ])("a link with %s", (_label, href, expected) => {
    const shown =
      new URL(href).hostname === "alice.github.io" ? "https://alice.github.io/en/" : top;
    expect(refusal(href, shown)).toBe(expected);
  });
});

describe("every reading of a query key or value, as the URL parser makes it (ADR 0031)", () => {
  const sameSiteAs =
    (url: URL): OnSite =>
    (other) => {
      const site = domainKey(url);
      return site !== undefined && domainKey(other) === site;
    };
  const top = "https://www.pixiv.example/en/";
  const refusal = (href: string, at = top) =>
    linkRefusal(new URL(href), sameSiteAs(new URL(at)), new URL(at));

  it.each([
    ["two backslashes", "%5C%5Cevil.example%2Fx"],
    ["a space before two slashes", "%20%2F%2Fevil.example%2Fx"],
    ["a tab before two slashes", "%09%2F%2Fevil.example%2Fx"],
    ["a scheme without slashes", "https%3Aevil.example%2Fx"],
    ["a scheme in capitals without slashes", "HTTPS%3Aevil.example%2Fx"],
  ])("refuses a link whose query value leads to another site after %s", (_label, value) => {
    expect(refusal(`https://www.pixiv.example/login?next=${value}`)).toBe("link-query-off-site");
  });

  it.each([
    ["a bare key", "https://www.pixiv.example/jump.php?https%3A%2F%2Fevil.example%2F"],
    ["a key with a value", "https://www.pixiv.example/jump.php?%2F%2Fevil.example%2F=1"],
    ["a key without slashes", "https://www.pixiv.example/jump.php?https%3Aevil.example%2Fx"],
  ])("refuses a link whose query key leads to another site: %s", (_label, href) => {
    expect(refusal(href)).toBe("link-query-off-site");
  });

  it.each([
    ["plain words as keys and values", "https://www.pixiv.example/login?lang=en&next=bookmarks"],
    ["a path of the site", "https://accounts.pixiv.example/login?return_to=%2Fbookmarks"],
    ["a URL that names no host", "https://www.pixiv.example/login?contact=mailto%3Aa%40b.example"],
  ])("lets a link pass with %s", (_label, href) => {
    expect(refusal(href)).toBeUndefined();
  });

  it("refuses a link that leads to the page itself or only to a fragment of it", () => {
    const at = `${top}?return_to=%2Fbookmarks`;
    expect(refusal(`${at}#login`, at)).toBe("link-same-page");
    expect(refusal(at, at)).toBe("link-same-page");
    expect(refusal(`${top}#login`, at)).toBeUndefined();
    expect(refusal("https://www.pixiv.example/login#top", at)).toBeUndefined();
  });

  it.each([
    ["a scheme without slashes", "?return_to=https%3Aevil.example%2Fx"],
    ["a scheme in capitals without slashes", "?return_to=HTTPS%3Aevil.example%2Fx"],
  ])("never counts a value that leads to another site on its own: %s", (_label, query) => {
    const at = new URL(`${top}${query}`);
    expect(returnTarget(at, sameSiteAs(at))).toBeUndefined();
  });

  it("lists the hosts every reading of a query key or value names", () => {
    const at = new URL(`${top}?https%3Aevil.example%2Fx=1`);
    const link = new URL("https://www.pixiv.example/login?next=%5C%5Cother.example%2Fx");
    expect(namedHosts(at, [link], 10)).toEqual([
      "evil.example",
      "www.pixiv.example",
      "other.example",
    ]);
  });
});
