# macOS and iOS Shortcuts

Two shortcuts are worth making. Both are four steps, and both use the same `/add`
route as everything else in this folder.

## Why there is no .shortcut file here

Since iOS 15 and macOS 12, the Shortcuts app imports a `.shortcut` file only
when it is signed, and signing goes through Apple: `shortcuts sign` on a Mac
signs with the Apple Account that Mac is signed in to, using Apple's servers.
An unsigned file built in this repository would not import, so none is shipped.
The four steps below make the same shortcut in a minute, with your own address
in it.

## "Save to nextDash" — from the share sheet

1. **Shortcuts → new shortcut → Shortcut Details → Show in Share Sheet.**
   Accept **URLs** and **Safari web pages** as input.
2. **Text** action: `https://nextdash.example.com/add?url=` — your own address.
   (Add `&token=…` at the end if your install has a capture token.)
3. **URL Encode** the shortcut input, then **Text** again to join the two:
   `[step 2][encoded input]`.
4. **Open URLs** with that text. Rename it *Save to nextDash*.

Sharing a page from Safari — on the Mac and on the phone — now ends in your
inbox. On iOS this is the route that works: Safari does not implement the web
share target the installed app declares, so the Shortcut is what puts nextDash
in the share sheet. The page it opens has **Never mind**, which takes the save
back for two minutes.

## "Save current tab" — from a keystroke

Same as above, but step 1 becomes **Get Current URL from Safari** and there is no
share-sheet input. Assign it a keyboard shortcut in **System Settings → Keyboard
→ Keyboard Shortcuts → Services**, and saving the page you are reading is one
key away.

## Sharing one you made

Once it works, **Share → Copy iCloud Link** (or **Share → File**, which signs the
file for you) gives a link or a file someone else can import. Take your token out
of step 2 first: whoever imports it gets what is in it.

## If it does nothing

The most common cause is a capture token: an install with `NEXTDASH_WRITE_TOKEN`
set refuses an unauthenticated capture, and Shortcuts shows the returned page
only if you add a **Show Web Page** step. Add `&token=…` to the text in step 2 —
use `NEXTDASH_CAPTURE_TOKEN`, not the write token, so a shortcut on a shared Mac
cannot do more than add a link.
