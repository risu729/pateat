// How the popup writes an internationalized domain name readably: the browser gives a
// host in its ASCII form, each label of a non-ASCII name as `xn--` and its Punycode (RFC
// 3492), which says nothing to the person, so the popup shows the name decoded beside it.

const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const INITIAL_BIAS = 72;
const INITIAL_N = 128;

function adapt(delta: number, points: number, first: boolean): number {
  let scaled = first ? Math.floor(delta / DAMP) : delta >> 1;
  scaled += Math.floor(scaled / points);
  let k = 0;
  while (scaled > ((BASE - T_MIN) * T_MAX) >> 1) {
    scaled = Math.floor(scaled / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * scaled) / (scaled + SKEW));
}

/** A base-36 digit's value: `a`–`z` 0–25, `0`–`9` 26–35. */
function digitValue(code: number): number | undefined {
  if (code >= 0x30 && code <= 0x39) return code - 22;
  if (code >= 0x61 && code <= 0x7a) return code - 0x61;
  if (code >= 0x41 && code <= 0x5a) return code - 0x41;
  return undefined;
}

/** One Punycode label's Unicode text (RFC 3492 section 6.2), or undefined when invalid. */
function decodeLabel(input: string): string | undefined {
  const at = input.lastIndexOf("-");
  const output = [...(at > 0 ? input.slice(0, at) : "")].map((char) => char.codePointAt(0)!);
  if (output.some((code) => code >= 0x80)) return undefined;
  let n = INITIAL_N;
  let i = 0;
  let bias = INITIAL_BIAS;
  for (let index = at > 0 ? at + 1 : 0; index < input.length;) {
    const before = i;
    let weight = 1;
    for (let k = BASE; ; k += BASE) {
      if (index >= input.length) return undefined;
      const digit = digitValue(input.charCodeAt(index++));
      if (digit === undefined) return undefined;
      i += digit * weight;
      if (i > 0x10ffff * 64) return undefined;
      const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
      if (digit < t) break;
      weight *= BASE - t;
    }
    bias = adapt(i - before, output.length + 1, before === 0);
    n += Math.floor(i / (output.length + 1));
    i %= output.length + 1;
    if (n > 0x10ffff) return undefined;
    output.splice(i, 0, n);
    i += 1;
  }
  // A label of the encoding always holds a character outside ASCII.
  return output.some((code) => code >= 0x80) ? String.fromCodePoint(...output) : undefined;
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
