# Pi Roam Sidebar for Chrome

Your Pi Roam chat in Chrome's side panel. Your sessions can read and act in the tabs you share.

## Install

1. `pi-roam plugin install https://github.com/asanchez75/pi-roam-browser-sidebar.git`
2. `git clone https://github.com/asanchez75/pi-roam-browser-sidebar.git`, then in Chrome open `chrome://extensions`, turn on
   **Developer mode**, choose **Load unpacked** and pick the clone's `extension/` folder.
3. Click the extension's button (or Alt+P). If Pi asks you to sign in: `pi-roam login --link`, press **Connect**, paste the link.

A grey page in the sidebar means step 1 is missing: Pi refuses to be framed without the plugin.

## Use

**Connect** becomes **Disconnect** while the sidebar is signed in and connected. Disconnect stops sharing tabs at once and
signs this Chrome profile out of Pi, normal Pi tabs included; a new `pi-roam login --link` connects again.

Open a session in the sidebar and ask about "this page". **Sees** chooses this tab (default), all tabs or nothing.

**and** chooses what it does: acts if I say yes (default), acts freely, or only reads.

Every session can use the browser while the sidebar is open and connected, whichever chat it shows: switch chats and the
others go on. With **this tab**, the chat shown means the tab in front; one in the background keeps the tab it last worked
in (or the one in front when you left it), and opens new tabs behind yours. Questions name the chat that asks and come one
at a time. Closing the sidebar or pressing Disconnect stops them all.

**real clicks and keys** (off by default) is for sites that ignore simulated ones, and for keys such as Tab, arrows and
shortcuts. Chrome shows a debugging banner while Pi acts. It works in the tab in front of its window, not while developer
tools are open on it; other tabs, and fields such as dates and lists, get simulated input. Covered elements are refused.

Reading: `tabs` (list) and `read` (text, HTML, or the page's controls). Acting: `interact` (click, fill, press, scroll,
edit or remove elements; also inside web components and embedded frames) and `navigate` (open, go, back, forward, reload, activate, close). Chrome keeps extensions out
of its own pages and the Web Store; PDFs, canvas apps and sleeping tabs may give nothing.

## Safety

- Any of your sessions can use the browser, also one you never opened in the sidebar, but only while nobody but you can
  open that session.
- Only this extension's fixed ID may frame Pi. Only a Pi on this computer can be connected.
- Password, hidden and secret-looking fields are masked in HTML; addresses lose their query. Anything visible on the page
  is not masked.
- An embedded frame of another site is asked about, and allowed, under its own address.
- The extension holds Chrome's `debugger` permission, a powerful one, for real clicks and keys only. It attaches just while
  such an action runs, never when the switch is off.
- Never, in any mode: pasting the clipboard, typing passwords, one-time codes or card details, choosing files, Pi's own local pages (framed ones too), addresses
  other than http(s).
- "Allow this chat everything on <site>" is for that chat alone and lasts until the sidebar closes. "Acts freely" stays on until you change it.
- What is read goes to your model provider and stays in the session's transcript.
- **Remaining risk:** a page can contain text written to trick the agent, and the agent may have a shell. It is told to
  distrust pages; that is not a barrier. Keep "acts if I say yes", and for untrusted sites use a session with the coding tools switched off.

## Test

In `plugin/`, with Node 26.15+: `npm install --ignore-scripts`, then `npm run check` and `npm test`
(`CHROMIUM_BIN` names a Chromium; Google Chrome itself no longer loads test extensions).
