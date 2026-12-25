import { afterEach, describe, expect, it } from "vitest";
import { MAX_TERMS_HOSTS, termsHosts } from "./terms";

// Runs in Chromium (vitest browser mode) so visibility is real. Synthetic hosts only.
afterEach(() => {
  document.body.innerHTML = "";
});
const read = (html: string) => {
  document.body.innerHTML = html;
  return termsHosts(document);
};
const evil = `<a href="https://evil.example/">Terms</a>`;
const operator = `<a href="https://www.operator.example/">Terms</a>`;

describe("termsHosts", () => {
  it("lists the hosts of the page's terms and privacy links, once each", () => {
    expect(
      read(`
        <main><input type="email"><button>Continue with email</button></main>
        <footer>
          <a href="https://www.operator.example/terms">Commercial Terms</a>
          <a href="https://www.operator.example/privacy">Privacy Policy</a>
          <a href="https://legal.operator.example/">利用規約</a>
          <a href="https://help.operator.example/" aria-label="プライバシーポリシー">?</a>
          <a href="https://social.example/">Follow us</a>
          <a href="https://sales.example/">Contact sales</a>
        </footer>`),
    ).toEqual({
      hosts: ["www.operator.example", "legal.operator.example", "help.operator.example"],
      doubted: [],
    });
  });

  it.each([
    ["not https", `<a href="http://evil.example/">Terms</a>`],
    ["marked as a user's", `<a rel="noopener UGC" href="https://evil.example/">Terms</a>`],
    ["not followed", `<a rel="nofollow" href="https://evil.example/">Terms</a>`],
    ["paid for", `<a rel="sponsored" href="https://evil.example/">Terms</a>`],
    ["in an article", `<article><p>${evil}</p></article>`],
    ["in a feed", `<div role="feed">${evil}</div>`],
    ["in a comment", `<div role="comment">${evil}</div>`],
    ["in a log", `<div role="log">${evil}</div>`],
  ])("only doubts by a link that is %s", (_, html) => {
    expect(read(html)).toEqual({ hosts: [], doubted: ["evil.example"] });
  });

  it("only doubts by a link in a component inside a comment", () => {
    document.body.innerHTML = `<div role="comment"><div id="host"></div></div>`;
    document.querySelector("#host")!.attachShadow({ mode: "open" }).innerHTML = evil;
    expect(termsHosts(document)).toEqual({ hosts: [], doubted: ["evil.example"] });
  });

  it("counts a script link as the page's own, and a hidden one not at all", () => {
    expect(
      read(`<a href="javascript:void 0">Terms</a><a hidden href="https://evil.example/">Terms</a>`),
    ).toEqual({ hosts: [], doubted: [location.hostname] });
  });

  it("reads only the dialog that signs in, not the page behind it", () => {
    expect(
      read(`<div>${evil}</div><div role="dialog"><input type="email">${operator}</div>`),
    ).toEqual({ hosts: ["www.operator.example"], doubted: [] });
    expect(read(`<div>${evil}</div><div role="dialog"><input type="email"></div>`)).toEqual({
      hosts: [],
      doubted: [],
    });
  });

  it("reads only what a dialog component's own dialog shows in its slot", () => {
    document.body.innerHTML = `<div>${evil}</div><div id="host"><input type="email">${operator}</div>`;
    document
      .querySelector("#host")!
      .attachShadow({ mode: "open" }).innerHTML = `<dialog open><slot></slot></dialog>`;
    expect(termsHosts(document)).toEqual({ hosts: ["www.operator.example"], doubted: [] });
  });

  it("reads the page beside a dialog that takes no input, as a cookie notice", () => {
    expect(
      read(`<footer>${operator}</footer><div role="dialog"><button>Accept</button></div>`),
    ).toEqual({ hosts: ["www.operator.example"], doubted: [] });
  });

  it("names nobody on a page with more hosts than it may answer", () => {
    const many = Array.from(
      { length: MAX_TERMS_HOSTS + 1 },
      (_, index) => `<a href="https://h${index}.operator.example/">Terms</a>`,
    );
    expect(read(many.join(""))).toEqual({ hosts: [], doubted: [] });
  });
});
