/**
 * A page that asks for an authenticator app's code in six number inputs without a
 * `maxlength`, each with an `id` made new on every render, as Tigerair Taiwan's
 * `/zh-TW/mfa-verify` read in the owner's Chrome on 2026-12-25 (#2335). Its words do not say
 * where the code comes from.
 */
export const digitCodePage = (count = 6) =>
  `<h1>兩階段驗證</h1><form class="q-form"><p>輸入驗證碼以完成登入</p>${Array.from(
    { length: count },
    () =>
      `<input type="number" pattern="\\d*" tabindex="0" id="f_${crypto.randomUUID()}" class="q-field__native">`,
  ).join(
    "",
  )}<label><input type="checkbox">信任此裝置</label><button type="submit">確認</button></form>`;
