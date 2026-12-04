# Custom Spaces

At start the app reads an extra file and shows up to three more spaces next to the external
spaces (tab, gate in the 3D scene, own view). Without the file, or with a broken one, the app
starts as before. While the app runs it notices changes of the file and adds, replaces or removes
the spaces by itself; no restart is needed. Code: `electron-app/custom-spaces.js`, hook in
`electron-app/external-spaces.js`, watch in `electron-app/custom-spaces-watch.js`.

## The file

- Path: the variable `CUSTOM_SPACES_DATEI`; without it `%LOCALAPPDATA%\VibeMind\custom-spaces.json`.
  Without the variable and without `LOCALAPPDATA` there is no file.
- Content: a JSON object. Only the field `app` is used, an array of entries
  `{ "id", "label", "icon", "color", "url" }` and the optional `"fassung"`. Everything else in the
  file is ignored.
- The file must be UTF-8 (a BOM is allowed).
- The file is read at start, and again whenever it changes while the app runs. The list is shared
  by the tabs, the scene and the views.
- A file larger than 256 KB (262144 bytes) is ignored as a whole. At start one log line says so
  (`[CustomSpaces] Datei zu gross, ignoriert`), without any content; while the app runs it counts
  as a file that cannot be read (see below).

## Changes while the app runs

- The app watches the folder of the file (the writer writes a `.tmp` file and renames it over the
  old one). A change shows after a few hundred milliseconds. If the folder did not exist when the
  app started, the file is checked every 5 seconds instead, so a change takes up to 5 s. Right
  after the watch starts the file is looked at once more, so a change in between is not missed.
- A new entry: tab and gate appear; its view is made when it is opened first.
- A removed entry: tab and gate go, its view is closed. Whoever is in that space is first taken
  to Ideas; whoever is on the way to it (gate, voice, task) is taken on to Ideas on arrival.
- Ctrl+R or F5 reloads the space in front (any space view, not only custom ones): a page that
  shows is reloaded where it is; a status card or a failed load is checked again like on first
  opening; with no space view in front the keys do nothing new. A view that broke
  after it had loaded (page process gone, a later load failed) is loaded afresh when shown next.
  Typed inside a space view, the keys reload that view. Pages inside space views do not receive
  Ctrl+R / F5 themselves.
- The same id with another `url` or `fassung`: its view is closed; if it is on screen, the new
  version is loaded and shown at once, otherwise when it is opened next.
- The same id with another `label`, `icon` or `color`: tab and gate are replaced (the tab keeps
  its place in the strip); the page is not loaded again.
- The whole file is read again each time, with the same rules per entry as at start. A readable
  file with an `app` array is the new list; `"app": []` removes all custom spaces.
- A file that cannot be read, is not JSON, is too large or has no `app` array keeps the last list;
  one log line says so (`[CustomSpaces] Datei nicht lesbar, letzte Liste bleibt`), without content.
- A file that is gone keeps the list for now and is looked at once more after 1 s. Still gone: the
  custom spaces go, as at a start without the file. Back by then: it is read as usual.
- The listed external spaces never change. Only the main process tells the renderer about the
  list; a message of that kind coming from the Python backend is dropped.

## Rules per entry

An entry that breaks a rule is dropped; the others stay. The log names the rule and the index of
the entry (`[CustomSpaces] Eintrag 2 verworfen: url`), never the label or the address.

| Field | Rule |
|---|---|
| `id` | `custom-` followed by lower-case letters and digits, parts joined by single `-`; at most 40 characters; not yet used by another space or an earlier entry |
| `label` | text of 1 to 40 characters after trimming, no control characters |
| `icon` | exactly one grapheme, at most 8 UTF-16 code units, no control characters, not blank |
| `color` | `#` and six lower-case hex digits, e.g. `#7c3aed` |
| `fassung` | optional version text, e.g. `v5`; 1 to 32 characters of `A-Z a-z 0-9 . _ -`. Missing: empty. A new version of a space keeps its address and changes only this field. It stays in the main process; the renderer never gets it |
| `url` | `http` or `https`; port 6201, 6202 or 6203 written in the address; host `127.0.0.1`, `localhost` or the value of `CUSTOM_SPACES_HOST`; path exactly `/`; no query, no fragment, no user name or password, no backslash |
| `label`, `icon` | no bidi controls and no invisible fillers (e.g. U+202E, U+200B, U+3164), no lone surrogates; the joiner U+200D is allowed inside an icon |

- At most three entries are taken. Each port has one fixed place in the scene (6201, 6202, 6203);
  a second entry with a port already taken is dropped.
- `CUSTOM_SPACES_HOST`: one extra allowed host name (trimmed, compared without case). Unset or
  empty: only `127.0.0.1` and `localhost` are allowed.

## What never comes from the file

`bearerEnv`, `access`, `preload`, `localPage`, `look`, `pathsEnv`, `position`, `urlEnv`,
`defaultUrl`, `expectTitle`, `hint` and `agent` are never read. The space is built field by
field from the checked values; its place comes from its port.

A custom space page is generated code and gets what an external page gets, nothing more: its own
session (`persist:space-<id>`), no preload, no Node, no key, no sign-in. Its view stays on its
own origin; a link to another origin opens in the browser. When the address does not answer, the
usual status card shows with the text "Dieser Space läuft gerade nicht."

Not part of this: a sign-in for custom spaces.
