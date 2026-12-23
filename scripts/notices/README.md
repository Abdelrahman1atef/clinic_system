# The texts and the exceptions the notices generator quotes

`scripts/third-party-notices.mjs` writes the notices file a clinic receives. Everything it writes is read from the tree that ships: each package's
version, the licence its own `package.json` declares, and the licence text in its own licence file. Two things cannot be read from a package, and
they live here.

## `components.json` - a component that ships inside a package, and the texts a package does not carry

`vendoredTexts` holds a licence text this repository keeps because a package that ships code under that licence carries no text for it. Each entry
names the file, the digest the generator verifies before quoting it, where the text came from and when it was retrieved. The generator quotes one of
these **only** when the package or the component has no text of its own; where a package does carry its own licence file, that file is what is
quoted, never this one.

| Licence | File | Source | Retrieved | sha256 |
|---|---|---|---|---|
| LGPL-3.0-or-later | `LGPL-3.0.txt` | <https://www.gnu.org/licenses/lgpl-3.0.txt> | 2026-12-23 | `e3a994d82e644b03a792a930f574002658412f62407f5fee083f2555c5f23118` |

`LGPL-3.0.txt` is the Free Software Foundation's published text, unmodified: 165 lines, fetched on the date in the table, and compared byte for byte
with the file at the source URL. It is checked in because the package that carries libvips - `@img/sharp-win32-x64`, whose `package.json` declares
`Apache-2.0 AND LGPL-3.0-or-later` - ships the Apache text and no LGPL text, and a notice that wrote the LGPL's words from memory would be a notice
nobody could check. The generator verifies the digest on every run, so a text edited in place fails the build rather than shipping.

`components` describes code that is not its own npm package: it ships inside one. The entry names the package it ships in, where the version is read
from (the carrier's own metadata - for libvips, `versions.json`'s `vips` key, not a DLL's file name), which files in the package prove it is there,
and the upstream release that version corresponds to. A component whose carrier is not in the tree is not written into the notices at all; a carrier
that is in the tree without the files the entry names is a failure, because the notice would then describe something that is not in the package.

## `exceptions.json` - a package with no licence text at all

A package that declares no licence and ships no licence file leaves nothing to quote. The generator stops rather than invent an entry, and lists the
package. Adding it here is the reviewed way to accept that: each entry is `{ "package": "<name>", "reason": "<why nothing can be quoted>",
"evidence": "<where that was checked>" }`, and the notices file prints the reason beside the package so a reader sees it rather than an omission.

The list is empty today. It is kept because the alternative - a generator that passes over a package it cannot describe - is the failure mode the
guard exists to catch.

## What this directory is not

It is not legal advice, and it draws no conclusion about whether the notices are sufficient. It records what ships and quotes what the packages and
this repository say about it.
