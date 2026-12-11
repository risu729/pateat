// How the popup writes an internationalized domain name readably: the browser gives a
// host in its ASCII form, each label of a non-ASCII name as `xn--` and its Punycode (RFC
// 3492), which says nothing to the person, so the popup shows the name decoded beside it.
// The path import keeps Node's deprecated core `punycode` module out of the resolution; the
// file is CommonJS, so it is read through its default export.
import punycode from "punycode/punycode.js";

/**
 * `host` (ASCII, as the browser writes it) with its `xn--` labels decoded to Unicode
 * text, but only when the browser encodes that text back to `host` itself; otherwise, as
 * for a label that does not decode or decodes to ASCII, `host` as it is.
 */
export function unicodeHost(host: string): string {
  let decoded: string;
  try {
    decoded = punycode.toUnicode(host);
  } catch {
    return host;
  }
  return decoded !== host && URL.parse(`https://${decoded}`)?.hostname === host ? decoded : host;
}
