# Highlighter (browser extension)

iOS-style text selection for the desktop, with a marker that never draws the same stroke twice.
The extension version of the Play experiment at `play-highlighter.html`.

## Try it in Chrome, Edge, Arc or Brave

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this `highlighter-extension` folder.
4. Pin it from the puzzle-piece menu, then reload any open tabs.

After you edit a file, press the reload arrow on the extension's card and reload the page.

To try it without installing, open `dev/index.html` from a local server (for example the site's
preview server at `/highlighter-extension/dev/`). It fakes the extension storage with localStorage.

## What's in here

| File | What it does |
| --- | --- |
| `manifest.json` | Manifest V3. Runs `content.js` + `content.css` on every http(s) and file page. Permissions: `storage`, `activeTab`. |
| `content.js` | Handles, glass menu, highlighting, saving. Ported from `site.js` (`#region highlighter`). |
| `content.css` | Styles for the highlight marks, which have to live in the page. |
| `popup.*` | Toolbar popup: on everywhere, on for this site, clear this page. |
| `dev/index.html` | Test page with a fake `chrome.storage`. |

## Differences from the site version

- The handles and menu are inside a closed shadow root, so a site's CSS can't restyle them.
- Highlights are `<mark class="rph-hl">`, and every class is prefixed `rph-` to avoid clashing with sites.
- Highlights are saved in `chrome.storage.local`, per page URL (including `?query`), as text quotes.
  Sites can't read them, and they survive small changes to the page.
- Light or dark ink is picked from the page's own background colour.

## Known limits

- Won't run on Chrome's own pages, the Chrome Web Store, the built-in PDF viewer, or apps that draw
  text on a canvas (Google Docs, Figma).
- Pages that load their text late (most web apps) get one more try 1.5 seconds after load. Text that
  changes after that can lose its highlights on that visit; they stay saved and come back if the text
  matches again.
- Sites with their own selection popups (Medium, Notion) will show both.
- File pages need **Allow access to file URLs** turned on in the extension's details.

## Publishing

To put it on the Chrome Web Store: zip this folder (without `dev/`), pay the one-off $5 developer fee,
and upload at the Chrome Web Store Developer Dashboard. It needs a short description, at least one
1280×800 screenshot, and a privacy note. It collects no data; highlights stay in the browser.
Firefox needs a small manifest change (`browser_specific_settings`) and a Mozilla add-ons account.
