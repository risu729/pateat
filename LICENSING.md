# Licensing

Copyright (c) 2026 Pateat contributors.

Pateat's extension in `apps/extension`, its linked code in `packages/contracts`,
and Pateat-authored build, test and installation
material needed for that extension are licensed under the GNU General Public
License version 3 only (`GPL-3.0-only`). The combined extension is conveyed
under that license. See [the full license](LICENSE-GPL-3.0.txt).

The program is distributed without any warranty, including the implied
warranties of merchantability or fitness for a particular purpose. You may
modify and redistribute it under GPLv3's terms.

Third-party works retain their own copyright and license notices. In particular,
the Recludat provider is used under GPL-3.0-only, the official OSS Bitwarden SDK
is used under its GPLv3 option, and the selected
shadcn/ui component retains its MIT notice. See the extension's
[third-party notices](apps/extension/public/THIRD-PARTY-NOTICES.md).

This scoped grant does not assert that the separate `services/api` program is
covered merely by residing in this repository. Any future combination with
GPL-covered code must be assessed before conveying that combination. The owner
web UI that the service sends to browsers bundles `packages/contracts`, so that
bundle is conveyed under GPL-3.0-only, as the owner decided on 2026-10-11 rather
than keeping separate API schemas outside `packages/contracts`. Each page names
its source commit and links the repository and the GPL text at that commit; the
third-party notices that must accompany the bundled libraries are served with
it.

When distributing an extension binary, provide the matching Corresponding Source
and build/install instructions with equivalent access next to the binary. A
compiled npm package or a mutable project homepage is not a source package.
See [source and build instructions](docs/sdk-source.md).
