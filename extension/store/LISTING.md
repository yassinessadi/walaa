# Chrome Web Store listing (for the owner to publish)

Nothing here is published by Walaa. To publish:

1. Make the package: `python -m walaa extension pack` (writes `dist/walaa-extension-<version>.zip`,
   with `manifest.json` at the top of the zip, as the Web Store wants it).
2. In the Chrome Web Store Developer Dashboard, add a new item and upload that zip.
3. Copy the texts below into the listing, add the screenshots (1280×800) and the 128×128 icon
   (`extension/icons/icon128.png`), and fill in the privacy tab from `PRIVACY.md`.

## Name

Walaa

## Summary (132 characters at most)

Show Walaa a task once on the sites you allow, or hand it the page you are on. Nothing is allowed until you say so.

## Description

Walaa is an assistant that runs on your own computer. This extension connects Chrome to it.

- Teach a task: press Record, do the task once on the sites you name, press Done. Walaa turns
  the clicks and the text you typed into steps you can read and change before it ever runs them.
- Read this page: hand Walaa the page you are on (its text and links), once, when you press the
  button. Use it on a shop's list of offers, then let Walaa compare them.
- Walaa search, your new tab: a full search page on your own search engine (SearXNG or Brave,
  set in Walaa): All, Images, News, Videos, more pages, time and language, suggestions, a
  knowledge panel and, when you ask, an answer by your AI with its sources. Or open Google in the
  tab as usual. Type w and a space in the address bar to search from there, with suggestions.
- Find by picture, live: when you ask in Walaa, the extension opens each result's page in a small
  minimized window, reads its photo, price and stock, and closes it. Only on sites you allowed.

Your choice, twice: in Walaa you choose what the extension may do (teach, read) and on which
sites; in Chrome you allow each site when the extension first needs it, and you can take it back
at any time from the popup. Nothing is allowed by default.

It talks only to your Walaa (http://localhost:4317, or the address you give it). Passwords and
card numbers are never recorded. Walaa is free for personal, non-commercial use.

## Category

Productivity

## Permissions: why each one is needed

| Permission                                                | Why                                                                                                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| storage                                                   | Keeps the recording in progress, Walaa's address and its rules in this browser.                                                            |
| scripting                                                 | Adds the recorder to the sites you allowed while you record, and reads the page you are on when you press Read this page.                  |
| activeTab                                                 | Read this page works on the tab you are looking at, only when you press the button.                                                        |
| contextMenus                                              | The right-click item “Walaa: read this when the skill runs”, while recording.                                                              |
| alarms                                                    | Tells your Walaa every two minutes that the extension is there (its version and the sites you allowed), so Walaa can show it as connected. |
| New tab page and omnibox keyword “w”                      | Walaa search: your words go to your Walaa, which asks your search engine. Google opens only when you press its button.                     |
| webNavigation (optional, asked the first time you record) | An address you type while recording becomes a “go to” step.                                                                                |
| Host permissions: localhost:4317                          | Your Walaa on this computer.                                                                                                               |
| externally_connectable: localhost:4317                    | Only Walaa's own page may ask the extension to read result pages for Find by picture, on sites you allowed.                                |
| Optional host permissions (asked per site)                | The sites you choose to record on. Chrome asks you for each one; none is allowed when you install it.                                      |

## Single purpose

Connects Chrome to the user's own Walaa assistant, to record a task the user shows on sites they
allow, and to hand it the page the user is on when they ask.
