/**
 * Steam's page for the code it mails (#2320), as read in the owner's Chrome on 2026-12-25
 * without its values: five plain text boxes without any name of their own, in a form of
 * nothing else, below a site search. Its generated class names are left out, and the
 * account and the mail domain are synthetic.
 */
export const letterCodeBox = `<input maxlength="1" autocomplete="none" role="button" type="text" value="">`;
export const letterCodePage = (boxes = letterCodeBox.repeat(5)) =>
  `<header><form id="store_search"><input type="hidden" name="snr" value="1"><input type="text" name="term" autocomplete="off"></form></header>
<h1>Sign in</h1>
<div><form id="code-form"><section>
  <div><div>Account: <span>synthetic-name</span></div><div>You have an email authenticator protecting this account.</div></div>
  <div><section><div class="Panel">${boxes}</div></section>
    <div><section><div><div>Enter the code from your email address at: <span>example.test</span></div></div></section></div></div>
  <a href="/help">Help, I no longer have access to the email address for this account</a>
</section></form></div>`;
