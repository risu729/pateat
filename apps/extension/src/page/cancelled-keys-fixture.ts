/**
 * Makes the page of `inputs` take characters only from the keys it draws beside their form, as
 * EPOS Net's 「ご本人様確認」 does (issue 1467, ADR 0067): its script cancels and stops the key,
 * click, focus and blur events of each input, and a key appends its value to the input last
 * reached, up to its `maxlength`. `after` runs once a key's value is in. Answers the values of
 * the pressed keys. With `readOnly`, the inputs are read-only too, as many a bank's PIN is.
 */
export function takeKeysOnly(
  inputs: readonly HTMLInputElement[],
  {
    keys = "8753142609",
    readOnly = false,
    after,
  }: { keys?: string; readOnly?: boolean; after?: (input: HTMLInputElement) => void } = {},
): string[] {
  const pad = document.createElement("div");
  pad.innerHTML = `<div>${[...keys]
    .map((key) => `<div><input type="button" value="${key}"></div>`)
    .join("")}</div><p><input type="button" value="一つ消す"></p>`;
  const [first] = inputs;
  (first!.form ?? first!).before(pad);
  const pressed: string[] = [];
  let reached = first!;
  for (const input of inputs) {
    input.readOnly = readOnly;
    for (const type of ["click", "keypress", "keyup", "keydown", "focus", "blur"])
      input.addEventListener(type, (event) => {
        if (type === "focus") reached = input;
        event.preventDefault();
        event.stopPropagation();
      });
  }
  pad.addEventListener("click", (event) => {
    const { value } = event.target as HTMLInputElement;
    pressed.push(value);
    if (value.length !== 1 || (reached.maxLength >= 0 && reached.value.length >= reached.maxLength))
      return;
    reached.value += value;
    after?.(reached);
  });
  return pressed;
}
