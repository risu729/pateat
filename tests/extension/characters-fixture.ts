import { html } from "./login-html";

/** The synthetic Hidden field's value the `/characters` page asks characters of. */
export const SECURITY_CODE = "86420";

/**
 * A generator of numbers in [0, 1) fixed by `seed` (mulberry32), so a page's positions are
 * the same on every load of one URL and differ between seeds.
 */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Three distinct positions of a value of `length` characters in order, never 1, 2 and 3. */
function draw(length: number, random: () => number): number[] {
  for (;;) {
    const picked = new Set<number>();
    while (picked.size < 3) picked.add(1 + Math.floor(random() * length));
    const positions = [...picked].toSorted((a, b) => a - b);
    if (positions.join() !== "1,2,3") return positions;
  }
}

/** The positions `/characters` asks for at `url`, of the password and of the security code. */
export function charactersPositions(url: URL, password: string): [number[], number[]] {
  const random = seeded(Number(url.searchParams.get("seed") ?? 1));
  const positions: [number[], number[]] = [
    url.searchParams.has("first") ? [1, 2, 3] : draw(Math.min(password.length, 20), random),
    draw(SECURITY_CODE.length, random),
  ];
  if (url.searchParams.has("past")) positions[1][2] = SECURITY_CODE.length + 1;
  return positions;
}

/**
 * `/characters`: a page that asks for chosen characters of a secret (ADR 0091), laid out
 * as Santander International's step 2 is: under the sentence that names the secret, one
 * column per character with its position ("1st", "8th") in a heading row of plain text
 * above an input of `maxlength` 1 whose own visually hidden label is the same for every
 * column. It asks for three characters of the password and three of the security code at
 * positions drawn from `?seed` (1 when absent), never all from the first, so other seeds
 * stand for other visits (`charactersPositions`). `?first` asks for the password's 1st,
 * 2nd and 3rd characters, `?select` asks in selects of single characters instead of
 * password inputs, and `?past` asks for a position of the security code past its end. The
 * Log on button counts its clicks and records whether every input held its character,
 * then shows the account or the rejection.
 */
export function charactersPage(url: URL, password: string): string | undefined {
  if (url.pathname !== "/characters") return undefined;
  const select = url.searchParams.has("select");
  const [passwordPositions, codePositions] = charactersPositions(url, password);
  return html(
    `<h1>Log on</h1><form id="logon"><div id="groups"></div><button id="login" type="button">Log on</button></form>`,
    `const password = ${JSON.stringify(password)};
    const code = ${JSON.stringify(SECURITY_CODE)};
    const ordinal = (n) => n + ([, 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th');
    const characters = [];
    for (let at = 0x21; at <= 0x7e; at++) characters.push(String.fromCharCode(at));
    const groups = [
      { id: 'pw', name: 'C1__LOGIN[1].SEEDEDMW', secret: 'Log on Password', label: 'MW Seeds', value: password, positions: ${JSON.stringify(passwordPositions)} },
      { id: 'code', name: 'C1__LOGIN[1].SEEDEDPIN', secret: 'Security Code', label: 'PIN Seeds', value: code, positions: ${JSON.stringify(codePositions)} },
    ];
    const root = document.getElementById('groups');
    for (const group of groups) {
      const sentence = document.createElement('div');
      sentence.textContent = 'Please enter the indicated characters from your ' + group.secret;
      const row = document.createElement('div');
      row.style.display = 'flex';
      group.positions.forEach((position, at) => {
        const column = document.createElement('div');
        const heading = document.createElement('div');
        heading.textContent = ordinal(position);
        const cell = document.createElement('div');
        const label = document.createElement('label');
        label.htmlFor = group.id + (at + 1);
        label.textContent = group.label;
        label.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)';
        let control;
        if (${select}) {
          control = document.createElement('select');
          control.append(new Option('', ''), ...characters.map((character) => new Option(character, character)));
        } else {
          control = document.createElement('input');
          control.type = 'password';
          control.maxLength = 1;
          control.autocomplete = 'off';
        }
        control.id = group.id + (at + 1);
        control.name = group.name + (at + 1);
        cell.append(label, control);
        column.append(heading, cell);
        row.append(column);
      });
      root.append(sentence, row);
    }
    document.getElementById('login').addEventListener('click', () => {
      sessionStorage.setItem('submitClicks', String(Number(sessionStorage.getItem('submitClicks') || 0) + 1));
      const matched = groups.every((group) => group.positions.every((position, at) =>
        document.getElementById(group.id + (at + 1)).value === group.value[position - 1]));
      sessionStorage.setItem('passwordMatched', String(matched));
      document.body.insertAdjacentHTML('beforeend', matched ? '<p id="authenticated">Authenticated</p>' : '<p id="rejected">Credentials rejected</p>');
      updateFixtureStatus();
    });`,
  );
}
