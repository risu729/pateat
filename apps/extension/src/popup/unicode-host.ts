// How the popup writes an internationalized domain name readably: the browser gives a
// host in its ASCII form, each label of a non-ASCII name as `xn--` and its Punycode (RFC
// 3492), which says nothing to the person, so the popup shows the name decoded beside it.
// The path import keeps Node's deprecated core `punycode` module out of the resolution; the
// file is CommonJS, so it is read through its default export.
import punycode from "punycode/punycode.js";

/** One Punycode label's Unicode text, or undefined when it is invalid. */
function decodeLabel(input: string): string | undefined {
  let text: string;
  try {
    text = punycode.decode(input);
  } catch {
    return undefined;
  }
  // A label of the encoding always holds a character outside ASCII.
  return /[^\0-\x7f]/u.test(text) ? text : undefined;
}

/**
 * `host` with each `xn--` label decoded to its Unicode text; a label that does not decode
 * stays as it was.
 */
export function unicodeHost(host: string): string {
  return host
    .split(".")
    .map((label) =>
      label.toLowerCase().startsWith("xn--") ? (decodeLabel(label.slice(4)) ?? label) : label,
    )
    .join(".");
}
