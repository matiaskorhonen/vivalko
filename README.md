# Vivalko

A browser extension that shows [Vivino](https://www.vivino.com/) ratings next to wines on [Alko.fi](https://www.alko.fi/), on listing, search and product pages. Built with [WXT](https://wxt.dev/).

## How it works

- **Content script** (`entrypoints/content.ts`) watches Alko's pages, which are a Next.js app, so it keeps up with client-side navigation. For each wine it reads the name, category and country (`utils/alko.ts`), skips anything that isn't a wine, and inserts a badge (`utils/badge.ts`) inside a Shadow DOM so Alko's styles don't affect it.
- **Popover** (`utils/popover.ts`) opens when you click a rating badge (Cmd/Ctrl-click still opens Vivino). Like the header of Vivino's wine page, it shows:
  - the bottle shot
  - producer and wine name
  - country, region, type and grapes
  - the rating

  The details come from the same Vivino search as the rating. Alko's Content Security Policy blocks images from Vivino, so the background worker downloads the bottle shot and passes it to the page as a `data:` URL. Grape names come from Vivino's grape list, which is cached for a month.
- **Label check** (`utils/label-match.ts`) runs when the popover opens. It lines up Alko's product photo with Vivino's bottle shot, compares the print on the labels, and adds a "similar label" note if they look alike. It never changes the match and says nothing when it can't confirm one: wines from the same producer often share a label design, and the right wine often has a newer label on one of the sites. Bag-in-box wines and Vivino's label photos are skipped.
- **Background worker** (`entrypoints/background.ts`) does the lookups. It caches results in `storage.local` for 7 days (or 1 day for "not found"), merges duplicate lookups that arrive at the same time, and runs at most 3 Vivino searches in parallel.
- **Vivino search** (`utils/vivino.ts`) queries the Algolia index behind Vivino's own search box, using the public, search-only key that vivino.com ships to browsers. This is an unofficial interface and may change without notice.
- **Alko catalog data** (`utils/alko-api.ts`) comes from `/api/search/product`, the endpoint Alko's own listing pages use. For each wine not already cached, the content script looks up the catalog producer there. It runs in the page because Alko's firewall turns away requests that don't come from a browser session. The old downloadable price list (`alkon-hinnasto-tekstitiedostona.xlsx`) no longer exists on the new site.
- **Matching** cleans up the Alko name first: it removes the vintage, packaging words like "hanapakkaus" or "Magnum", availability notes and alcohol percentages (`utils/normalize.ts`). It then scores Vivino's results on:
  - how well the producer and wine-name words overlap, including Alko's catalog producer
  - country
  - whether Vivino has ratings for that vintage

  It rejects results that contradict Alko's category, such as a white for a red, a sparkling wine for a still one, or a non-rosé for a rosé. If the name alone gives no confident match, it searches again with the producer added.

  Matching is deliberately strict, because a wrong rating is worse than none, so an unclear match shows "ei löytynyt" with a link to a Vivino search instead. When the vintage has enough ratings, the badge shows the vintage rating; otherwise it shows the rating across all vintages and says so.

## Development

```bash
pnpm install
pnpm dev            # Chrome, with the extension loaded and hot reload
pnpm dev:firefox
pnpm test           # unit tests (vitest)
pnpm compile        # type-check
pnpm build          # .output/chrome-mv3
pnpm zip            # store-ready zip
```

### Safari

Safari extensions ship inside a macOS/iOS app. The Xcode project in `safari/Vivalko` was generated with `xcrun safari-web-extension-packager` and references the files in `.output/safari-mv3` instead of copying them, so build first:

```bash
pnpm build:safari   # .output/safari-mv3
pnpm xcode          # build, then open the Xcode project
```

In Xcode, run the "Vivalko (macOS)" or "Vivalko (iOS)" scheme, then enable the extension in Safari's settings. Unsigned builds need Develop → Developer Settings → "Allow unsigned extensions". Archive from Xcode to submit to the App Store; keep `MARKETING_VERSION` in the project in step with `package.json`.

### Userscript

Vivalko also builds as a single userscript for [Userscripts](https://github.com/quoid/userscripts) (Safari), Tampermonkey or Violentmonkey:

```bash
pnpm build:userscript   # .output/userscript/vivalko.user.js
```

It shares the page code (`utils/decorate.ts`) and the Vivino lookups (`utils/service.ts`) with the extension. The entry point and the parts that stand in for the extension APIs are in `userscript/`: `GM.xmlHttpRequest` replaces the background worker's cross-origin requests, and GM storage replaces `browser.storage`, through an alias for `wxt/utils/storage`. The metadata block is generated in `userscript/vite.config.ts`. Keep its `@match` and `@connect` lines in step with the manifest.

The userscript has no toolbar icon or popup. To turn it off, disable it in the userscript manager. Each tab runs its own lookups, but cached ratings are shared.

The test fixtures in `tests/fixtures/` are recorded Vivino search responses.

## License

[MIT](LICENSE)
