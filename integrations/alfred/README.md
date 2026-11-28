# Alfred

[`nextDash.alfredworkflow`](nextDash.alfredworkflow) is a ready-made workflow
(Alfred 5 with the Powerpack). Double-click it to import, then open **Configure
Workflow** and fill in:

- **nextDash address** — where your nextDash lives, as you open it in the
  browser, e.g. `https://nextdash.example.com`.
- **Capture token** — only when the install runs with `NEXTDASH_WRITE_TOKEN`.
  Use its `NEXTDASH_CAPTURE_TOKEN`: that one opens capture and nothing else.

It has two keywords:

| Keyword | Does |
|---|---|
| `nd <address> [title]` | Saves the address to the inbox, with the rest of the line as its title. |
| `ndtab` | Saves the front tab of Safari, Chrome, Arc, Brave or Edge. macOS asks once whether Alfred may control the browser. |

A notification shows nextDash's answer: *Saved to the inbox*, *Already in the
inbox*, *Not saved* (a token is missing) or *nextDash did not answer at …*.

Both save through `GET /add` with `curl --data-urlencode`, like everything in
this folder. Nothing else is in the workflow: the scripts are inline, so you can
read them in Alfred (double-click a **Run Script** box) or in
[`workflow/info.plist`](workflow/info.plist) before you import.

## What is tested

The save script was run, as it is in the plist, against a live nextDash: an
address with its own `?x=1&y=2` and a title with an ampersand, the same link a
second time, an empty line and a server that is not there. The structure of the
file (a zip with `info.plist` and `icon.png` at the top, every connection
pointing at an object that exists, the two keywords, the settings) is checked
by `TestAlfredWorkflowImportsAsBuilt` in `internal/app`. The workflow has not
been imported into Alfred here, and `ndtab` has not been run: it needs Alfred, a
desktop session and the automation permission.

## Changing it

Edit [`workflow/info.plist`](workflow/info.plist) (or change the workflow in
Alfred and export it over that file), then rebuild the zip from inside that
folder:

```sh
cd integrations/alfred/workflow
rm -f ../nextDash.alfredworkflow
zip -X ../nextDash.alfredworkflow info.plist icon.png
```

The test fails when the zip and the plist differ.
