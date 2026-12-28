# Build and test

Use Node.js 22.14 or later. From the repository root:

```sh
npm ci
npm run build
```

Open `dist/index.html` for European Portuguese or `dist/en-GB/index.html` for British English. Each file includes the game, fonts and notices. On the website and Android, switch editions from the home screen. Each language keeps its own progress.

Theme colours and the light/dark switch are shared in `src/theme.css` and `src/theme.js`. The device theme is used until the player chooses one; `matiz.theme` stores that choice separately from progress and across editions on the same origin. If storage is blocked, the switch still works for the current page.

## Progress files

**Export progress** writes one JSON file with every edition's save and the completed daily dates. On import, [`src/backup.js`](../src/backup.js) checks the file format, save versions, daily dates and word progress fields before merging the saves.

- Each word keeps the more advanced of its two records. Counts are never added together, so shared answers count once.
- Streak dates are combined. Best scores, the latest daily and first challenge attempts are kept.
- An unfinished practice round is imported only when that edition has no saved round or word progress on the device. The game checks the round when it loads the save and skips it if it cannot be restored.

When the save format changes, update this merge and its tests too. Raise the save version, or `FORMAT` in `src/backup.js`, if older builds cannot read the new file. They will ask the player to update.

## Checks

```sh
npm run content:check
npm run archives:check
npm test
npm run build:site
npx playwright install chromium
npm run test:browser
node tests/site.mjs
```

For content changes, build first and commit the generated challenge archives. Keep older archives so shared links continue to work.

Browser tests cover play, interruption, persistence and the word collection at phone width. Set `MATIZ_BROWSER` to an installed Chromium browser, or `MATIZ_CDP` to the forwarded WebView debugging endpoint of a fresh Android test emulator to test inside the APK.

`npm run build:reviewed` builds only when every playable word has its review credit and reference. The public pilot also includes questions awaiting editorial review.

## Android

Install JDK 17 or 21 and Android SDK Platform 34. Set `ANDROID_HOME`, then run `./gradlew assembleDebug` from `android` (`gradlew.bat assembleDebug` on Windows).

The task builds the game into `android/build/outputs/apk/debug/matiz-debug.apk`. This offline package requests no network permission. Debug builds are for personal testing; browser and Android saves are separate. Players can move progress between them with a file.

Before public Android distribution, prepare a signed release. Changing the signing key requires reinstalling, which clears the save, so ask pilot players to export their progress first and import it afterwards. [Android app signing](https://developer.android.com/studio/publish/app-signing)

[Contributing](../CONTRIBUTING.md) · [Maintaining and publishing](maintaining.md)
