# Installation

Pateat is released as a ZIP file on
[GitHub Releases](https://github.com/risu729/pateat/releases) that you load into
Chrome as an unpacked extension. You can also
[build it from source](#build-from-source).

## Requirements

- Google Chrome 145 or later on a desktop computer. Pateat targets Chrome
  installed on your own computer; other Chromium browsers are not tested, and
  hosted browsers are not tested except as noted below.
- A browser that lets you load an unpacked extension. An administrator can set a
  browser's policy to block every extension they did not install, and Pateat
  cannot be loaded in such a browser. The cloud browser of ChatGPT dots does
  this: on 2026-10-30, **Load unpacked** failed with "extension installation is
  blocked by policy", and `chrome://policy` showed `ExtensionInstallBlocklist`
  set to `["*"]` by the machine's mandatory policy. The dots help pages read on
  2026-11-04 describe no way for a user or a workspace administrator to add an
  extension ([issue #1156](https://github.com/risu729/pateat/issues/1156)). One
  user reports installing Google Chrome separately on the dot's computer, with
  the owner's approval, and adding an extension there; the dot's tasks still
  used the managed browser
  ([openai/codex#50057](https://github.com/openai/codex/issues/50057),
  2026-10-01). The owner found the same: a separately installed Chrome could be
  driven, but it could not be made the dot's default browser, so it does not
  help.
- A Bitwarden account on Bitwarden Cloud (US or EU), on a self-hosted Bitwarden
  server, or on the latest release of
  [Vaultwarden](https://github.com/dani-garcia/vaultwarden), reached over HTTPS
  (or plain HTTP on `localhost` or `127.0.0.1`). On Bitwarden's own servers,
  only one Bitwarden Cloud US account has been tested so far; Vaultwarden is
  tested automatically against a recent release.
- A Pateat service to pair with, which holds your settings and recipes. See
  [the Pateat service](./setup.md#the-pateat-service) before you install.

## Install a release

1. Download `pateat-<version>-chrome.zip` from the latest release on
   [GitHub Releases](https://github.com/risu729/pateat/releases). The
   `pateat-<version>-managed.crx` file beside it is only for managed browsers
   that get their vault from a host, not for your own Chrome.
2. Extract it into a folder that you keep. Chrome loads the extension from that
   folder each time it starts, so do not delete or move it.
3. Open `chrome://extensions` and turn on **Developer mode** in the top-right
   corner.
4. Press **Load unpacked** and choose the extracted folder, the one that holds
   `manifest.json`.
5. Pin Pateat to the toolbar from the extensions menu (the puzzle-piece icon),
   so that you can see what it did on each page.

Chrome does not show its usual permission prompt for an unpacked extension:
Pateat gets access to every HTTPS and plain HTTP site as soon as it is loaded.
[Permissions](./permissions.md) explains what that access is for and how to
limit it.

Pateat's extension ID is fixed by the key in its manifest, so every release
keeps the same ID and the same data in Chrome.

## Update to a new release

1. Delete the contents of the folder you loaded, and extract the new release's
   ZIP file into the same folder.
2. On `chrome://extensions`, press the reload button on Pateat's card. Unless
   the [vault timeout](./setup.md#vault-timeout) is **Never**, this locks the
   vaults; unlock them on the settings page.

Do not press **Remove**: removing the extension deletes everything it stored in
Chrome, including the vault connection and the service pairing, and you would
have to [set it up](./setup.md) again. Removing it does not revoke its device on
the Pateat service; the device's credential stays valid until you revoke it on
the service or it expires after 90 days unused.

## Build from source

Building needs [mise](https://mise.jdx.dev/) and Git. In a clone of the
[repository](https://github.com/risu729/pateat):

```sh
mise install
mise run //apps/extension:build
```

The extension is written to `apps/extension/.output/chrome-mv3/`. Load that
folder with **Load unpacked** as above. The
[development guide](https://github.com/risu729/pateat/blob/main/docs/development.md)
covers the rest of the toolchain.

## Source code and license

The Pateat extension is free software under the GNU General Public License
version 3 only. It runs the Recludat provider locally and uses the official
Bitwarden SDK under its GPLv3 option. Each release links its
[Corresponding Source](https://github.com/risu729/pateat/blob/main/docs/sdk-source.md),
including the released Pateat commit and the exact Recludat provider and
Bitwarden SDK sources used in that build. See
[licensing](https://github.com/risu729/pateat/blob/main/LICENSING.md).

## Chrome Web Store

Pateat may also be published on the Chrome Web Store if the store's policies
allow it. A store item gets an extension ID assigned by the store, so moving
from an unpacked install to the store item means setting it up and pairing
again.
