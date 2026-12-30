# Stock Advisor Pro: rules for changing this code

## Every change needs tests

Any code change or new feature must:

1. Include unit and/or UI tests in `tests/`. A bug fix needs a test that fails without the fix.
2. Pass `npm run test:coverage` before it is finished. This enforces **100% function coverage of `src/`**.
3. Pass `npm run check` (also runs before `npm start`).

Never lower the threshold, exclude files, or skip a test to get a pass. Fix the code or write the missing test.

| Command | What it does |
| --- | --- |
| `npm test` | Run all tests once |
| `npm run test:watch` | Re-run tests as files change |
| `npm run test:coverage` | Run all tests and print the coverage table |

## Where tests go

- `tests/unit/`: calculations and logic (option pricing, Greeks, paper account, cloud sync)
- `tests/ui/`: every page, form, chart and dialog
- `tests/helpers/app.js`: `loadApp()` loads the real scripts with fake data; also `click`, `type`, `key`, `text`, `until`
- `tests/helpers/fake-api.js`: fake `window.api` with fixed prices. Tests must never use the network
- `tests/helpers/ViewHost.jsx`: `mountView(render, 'portfolio')` mounts a page through React Testing Library

Check financial maths against known textbook values with `.toBeCloseTo(value, 2)`. Also test 0 days to expiry, 0% volatility, zero or negative prices, and empty input: nothing may return `NaN` or crash.

Code for the main process that can be separated from Electron goes in `src/main/` with unit tests (see `local-store.js`). `main.js` and `preload.js` are outside `src/` and not covered by these tests. Check changes to them by running the app.

## How the app is built

- Electron with plain JavaScript. No React or TypeScript in the app; React is only a test tool.
- Each file in `src/` is a script that adds to `window`, loaded in order by `src/index.html`. A new file needs a `<script>` tag there.
- Pages are `window.VIEWS.<name>(root)`. Draw into the `root` you are given, because the user may already have moved to another page.

## Rules

- Every chart over time needs timeframe buttons from `src/timeframe.js`. Include months and YTD; nothing longer than 5Y except "ALL".
- Use the design tokens in `styles.css`: four font sizes (`--fs-1` to `--fs-4`) and 8-point spacing.
- `prompt()` doesn't work in Electron. Use `src/dialogs.js`.
- Escape any text from users or the internet before putting it in HTML.
- Background saves (price marks, timestamps) must pass `quiet` to `storeSet`, or cloud sync treats them as user edits.
- Never use the Mac Keychain (`safeStorage` on macOS). The app has no Apple certificate, so macOS asks for a password after every update.
- Never overwrite a saved data file that can't be opened. Rename it.
- Broker statements are private. Read them on this computer only, and never put imported trades in notes, exports or AI requests. The AI fallback needs the user's explicit consent each time.

## Releasing

1. Set the version in `package.json` and `package-lock.json`; update `CHANGELOG.md` and `release-notes.md`.
2. Run `npm run test:coverage`.
3. Run `npm run release:win`, then commit and push within 2 hours. The push builds the Mac version and adds it to the same release. If the build starts too late, start "Build Mac" by hand from the Actions tab (Run workflow); that has no time limit.
4. Edit the release on GitHub and paste in `release-notes.md`. electron-builder only puts the notes in `latest.yml`, for the updater; it doesn't add them to the release page.

Don't use `ship:win` if the version is already set: it raises it again and replaces the notes.
