# Next

One List, one unfinished Item at a time. Open the same URL in two windows and take turns packing for the cabin. Try a window at 368 × 448 CSS pixels for just the device screen. The larger view includes the editor and undo history.

## Run locally

Use Node 26, the repo's installed workspaces, and [Blood 0.0.26](https://github.com/anomalyco/blood/releases/tag/v0.0.26) on PATH. Run from the repository root.

```sh
npm start -w @djibb/next
```

Open http://127.0.0.1:4368. If the native core is already built, `node apps/next/server.mjs` skips compilation. To run the Blood tests and the two-window browser test, install the repo’s Playwright Chromium and run `npm test -w @djibb/next`.

**Edit list** accepts [djibb Markdown](../../docs/adr/0012-list-as-markdown-and-json-encoding.md). Copy your progress before replacing the List. The host starts with [cabin.md](cabin.md) and saves subsequent changes in ignored `state.json`. All windows share the same history. There is no cloud account, remote synchronization or backup. Keep this unauthenticated host on loopback.

## How it works

The Node host uses djibb’s parser and encoder. It walks Groups in document order and calls [Blood](next.blood) once per action with just the quantities. Blood computes the changed value, next index and remaining count. Done sets the exact target. A step moves one unit and stops at the target if it crosses it. A count above target still needs attention.

The host serializes changes, writes a temporary file and renames it before publishing the view over server-sent events. A tap includes the revision displayed at pointer down. A stale revision gets HTTP 409. This protects a second screen from completing a different Item. This local revision has no meaning in Replicache. A future connected client should use entity and Item IDs from a pull, preserve the intent across retries, and handle server refusals.

## Taking it to the Waveshare board

The browser simulates the display. No firmware is included. Blood 0.0.26 has no ESP32 target, but two [community ports](https://github.com/anomalyco/blood/issues/3561) report running on ESP32-S3 hardware through ESP-IDF, one of them in full firmware. We haven't tried either.

1. Check each board against [Waveshare’s version table](https://docs.waveshare.com/ESP32-S3-Touch-AMOLED-1.8/Firmware-Flashing). V1 pairs SH8601 with FT3168. V2 pairs CO5300 with CST820. Keep the matching factory image for recovery.
2. Start with the [board examples](https://docs.waveshare.com/ESP32-S3-Touch-AMOLED-1.8) for display, touch and power. Replace the demo screen with an LVGL view. Use the cabin artwork as a static bitmap. Verify touch coordinates and wake behavior on the actual hardware.
3. For a standalone gift, bundle a personalized List, build the small step rule from [next.blood](next.blood) with one of those ports, or write it in C++ with the same test cases, and save progress in nonvolatile storage. No Wi-Fi setup required.
4. For paired gifts, keep Blood on a host and add an authenticated transport. Send only the current Item, Group path, revision and progress. Send back an action with that revision. Never expose the local editor API to the network.

Licensed under [PolyForm Shield 1.0.0](LICENSE).
