# Extension licensing and Corresponding Source

The extension and linked Pateat packages use GPL-3.0-only under
[the scoped license grant](../LICENSING.md). The official OSS SDK is used under
its GPLv3 option; the commercial package is not selected.

## Pinned upstream source

The extension pins `@risu729/recludat-provider` and `@risu729/recludat-client`
to the same release in [its manifest](../apps/extension/package.json). The
installed provider pins the exact OSS SDK version. The build checks all three
packages against `bun.lock` and resolves the SDK from the provider's own
dependency tree. The installed SDK's `VERSION` identifies the matching upstream
source commit. The package contains generated JavaScript, WASM and declarations;
it is not the preferred Rust source for modifying the SDK.

Both production and probe builds render `THIRD-PARTY-NOTICES.md` and
`legal.html` from the installed provider version and the SDK's version and
`VERSION`, including links to
the exact source archive, license selection and upstream build instructions.
Their tracked files in `apps/extension/public/` are templates; use the rendered
files in the built extension for those links. A stale install or a manifest/lock
mismatch fails the build.

`mise run check:sdk-source`, part of `mise run check`, checks the same metadata,
renders the notices in memory and prints the resolved SDK version and source
commit. It also checks that the Vaultwarden fixtures pin the extension's
provider version and builds the managed adapter in memory to check that its
bundle excludes the SDK and provider transport. Normal provider and SDK
updates therefore update the notices through the build. Every distributed
binary still needs matching source.

Pateat integrates the unmodified OSS package through its own local cryptographic
boundary as of 2026-10-10. No Bitwarden endorsement or trademark grant is
implied.

## Build and installation

For the Pateat revision accompanying an artifact, install the tools pinned in
`mise.toml` and `mise.lock`, then run `mise run //apps/extension:build`, which
installs the frozen dependencies first. The independent synthetic test variant
is built by `mise run //apps/extension:build:probe`. See
[development](development.md) for checks and the installed-Chrome probe setup.
Chrome's developer-mode Load unpacked action can load the emitted extension
directory; no private signing key is required to run a modified unpacked copy.

To rebuild the SDK itself, use the exact upstream source commit printed by
`mise run check:sdk-source` (also recorded in the built notices). At that
commit, follow `crates/bitwarden-wasm-internal/README.md`, its `build.sh`,
`rust-toolchain.toml` and `.github/workflows/build-wasm-internal.yml` in the
[SDK repository](https://github.com/bitwarden/sdk-internal). Those files own the
tool requirements and WASM build recipe; do not substitute the tool versions or
build instructions from upstream's current branch. Select the OSS build without
the commercial `-b` option. Preserve `Cargo.lock`, interfaces, build scripts and
required dependency source.

Pateat loads the packaged native WASM in its extension Worker, without the
JavaScript fallback. Pateat has not verified a byte-identical rebuild of the
published SDK WASM. Do not describe package version/source mapping or generated
notices as a reproducible-build result.

## Binary distribution gate

Before conveying an extension ZIP, make its exact Pateat source revision and the
matching Recludat provider and SDK source available from the same release page,
as most GPL projects do (GPLv3 section 6(d)): the repository at the release tag
holds the build and install scripts, configuration, lockfiles, interfaces,
copyright notices and license texts, and `bun.lock` pins every other package.
Verify the links for that artifact. Keep the source available as long as the
binary is offered; Pateat never deletes a release. A notice promising future
source does not satisfy this gate.

### Release source

The [extension release workflow](delivery.md#extension-releases) attaches only
the ZIP, the managed CRX and `SHA256SUMS` to each GitHub Release; the owner
chose the smallest release that matches common practice over packing every
dependency's source (2026-11-03 12:45 UTC: "there is no need to provide more
than is common, so make the distributed files as small as possible"). It
replaced an archive of the revision, the SDK's upstream archive and the registry
tarball of every bundled package (about 24 MB), which went further than other
projects. The release text links:

- the tag's "Source code" archives, which GitHub attaches to every release: the
  exact Pateat revision, including the service code, which the gate allows but
  does not require;
- the [Recludat](https://github.com/risu729/recludat) source archive for the
  installed provider's release tag, including the shared WebAuthn helpers, the
  client in the managed build and package build instructions;
- the SDK source: `bitwarden/sdk-internal` at the commit the installed package's
  `VERSION` names, with its archive URL, as the built notices also do;
- `bun.lock`, in the tag archive, for the version of every other package.

Releases and their files are kept forever (owner, 2026-11-03 12:34 UTC,
"keep them forever").
