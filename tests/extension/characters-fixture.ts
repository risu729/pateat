import { html } from "./login-html";

/** The synthetic Hidden field's value the `/characters` page asks characters of. */
export const SECURITY_CODE = "86420";

/**
 * `/characters`: a page that asks for chosen characters of a secret (ADR 0091), laid out
 * as Santander International's step 2 is: under the sentence that names the secret, one
 * column per character with its position ("1st", "8th") in a heading row of plain text
 * above an input of `maxlength` 1 whose own visually hidden label is the same for every
 * column. It asks for three characters of the password and three of the security code at
 * positions it draws anew on every load, never all from the first. `?select` asks in
 * selects of single characters instead of password inputs, and `?past` asks for a
 * position of the security code past its end. The Log on button counts its clicks and
 * records whether every input held its character, then shows the account or the
 * rejection.
 */
export function charactersPage(url: URL, password: string): string | undefined {
  if (url.pathname !== "/characters") return undefined;
  const select = url.searchParams.has("select");
  const past = url.searchParams.has("past");
  return html(
    `<h1>Log on</h1><form id="logon"><div id="groups"></div><button id="login" type="button">Log on</button></form>`,
    `const password = ${JSON.stringify(password)};
    const code = ${JSON.stringify(SECURITY_CODE)};
    const ordinal = (n) => n + ([, 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th');
    // Three distinct positions in order, never 1, 2 and 3.
    function draw(length) {
      for (;;) {
        const picked = new Set();
        while (picked.size < 3) picked.add(1 + Math.floor(Math.random() * length));
        const positions = [...picked].sort((a, b) => a - b);
        if (positions.join() !== '1,2,3') return positions;
      }
    }
    const characters = [];
    for (let at = 0x21; at <= 0x7e; at++) characters.push(String.fromCharCode(at));
    const groups = [
      { id: 'pw', name: 'C1__LOGIN[1].SEEDEDMW', secret: 'Log on Password', label: 'MW Seeds', value: password, positions: draw(Math.min(password.length, 20)) },
      { id: 'code', name: 'C1__LOGIN[1].SEEDEDPIN', secret: 'Security Code', label: 'PIN Seeds', value: code, positions: draw(code.length) },
    ];
    if (${past}) groups[1].positions[2] = code.length + 1;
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
