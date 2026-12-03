# Custom Spaces

At start the app reads an extra file and shows up to three more spaces next to the external
spaces (tab, gate in the 3D scene, own view). Without the file, or with a broken one, the app
starts as before. Code: `electron-app/custom-spaces.js`, hook in `electron-app/external-spaces.js`.

## The file

- Path: the variable `CUSTOM_SPACES_DATEI`; without it `%LOCALAPPDATA%\VibeMind\custom-spaces.json`.
  Without the variable and without `LOCALAPPDATA` there is no file.
- Content: a JSON object. Only the field `app` is used, an array of entries
  `{ "id", "label", "icon", "color", "url" }`. Everything else in the file is ignored.
- The file must be UTF-8 (a BOM is allowed).
- The file is read **only at start**: once per process, and the list is then shared by the tabs, the scene and the views. A new or changed space appears after a restart of the app.
- A file larger than 64 KB (65536 bytes) is rejected as a whole.

## Rules per entry

An entry that breaks a rule is dropped; the others stay. The log names the rule and the index of
the entry (`[CustomSpaces] Eintrag 2 verworfen: url`), never the label or the address.

| Field | Rule |
|---|---|
| `id` | `custom-` followed by lower-case letters and digits, parts joined by single `-`; at most 40 characters; not yet used by another space or an earlier entry |
| `label` | text of 1 to 40 characters after trimming, no control characters |
| `icon` | exactly one grapheme, at most 8 UTF-16 code units, no control characters, not blank |
| `color` | `#` and six lower-case hex digits, e.g. `#7c3aed` |
| `url` | `http` or `https`; port 6201, 6202 or 6203 written in the address; host `127.0.0.1`, `localhost` or the value of `CUSTOM_SPACES_HOST`; path exactly `/`; no query, no fragment, no user name or password, no backslash |
| `label`, `icon` | no bidi controls and no invisible fillers (e.g. U+202E, U+200B, U+3164), no lone surrogates; the joiner U+200D is allowed inside an icon |

- At most three entries are taken. Each port has one fixed place in the scene (6201, 6202, 6203);
  a second entry with a port already taken is dropped.
- `CUSTOM_SPACES_HOST`: one extra allowed host name (trimmed, compared without case). Unset or
  empty: only `127.0.0.1` and `localhost` are allowed.

## What never comes from the file

`bearerEnv`, `access`, `preload`, `localPage`, `look`, `pathsEnv`, `position`, `urlEnv`,
`defaultUrl`, `expectTitle`, `hint` and `agent` are never read. The space is built field by
field from the five checked values; its place comes from its port.

A custom space page is generated code and gets what an external page gets, nothing more: its own
session (`persist:space-<id>`), no preload, no Node, no key, no sign-in. Its view stays on its
own origin; a link to another origin opens in the browser. When the address does not answer, the
usual status card shows with the text "Dieser Space läuft gerade nicht."

Not part of this: adding or removing spaces while the app runs, and a sign-in for custom spaces.
