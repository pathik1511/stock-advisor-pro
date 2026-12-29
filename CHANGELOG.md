# Changelog

All notable changes to Stock Advisor Pro.

## [1.0.24] - 2026-12-29

- Fixed the Mac app reporting itself as "damaged" on Apple Silicon — the app bundle is now ad-hoc signed
- Check for updates now works on macOS — it finds new versions and links straight to the download

## [1.0.23] - 2026-12-29

- Options Simulator can now execute a strategy — one click opens every leg in your paper account
- Added an expiry picker to the strategy builder
- Fixed paper positions showing a false 100% loss — marks now use live bid/ask from the option chain
- Restored the neural predictions overlay on Recommendations
- Fixed "Forgot password?" on the sign-in screen, which previously did nothing
- The + button on the options chain now says it adds to your real portfolio, not paper
- Fixed the date picker rendering as a white box in dark mode

## [1.0.22] - 2026-12-15

- macOS version now available — download the .dmg for Intel or Apple Silicon
- No changes to app features in this release

## [1.0.21] - 2026-09-24

- Added Amazon Bedrock and xAI Grok as AI providers (now 5 to choose from)
- New Intelligence Desk — 5 specialist analysts brief a CMIO for a single action plan per ticker
- You can now record stock sales with a new Realized P&L panel, including partial sales, CSV export and undo
- News alerts are now opt-in — they were firing without being armed
- Fixed AI replies getting cut off mid-sentence
- Updated the default Gemini model after Google retired gemini-2.0-flash
- Refreshed the top bar and navigation, and fixed the search icon overlapping the placeholder
- Sign-in now waits out a cloud server that is still waking up instead of failing

## [1.0.20] - 2026-06-06

- Bug fixes and minor improvements.

## [1.0.19] - 2026-06-06

- Bug fixes and minor improvements.

## [1.0.18] - 2026-06-06

- Bug fixes and minor improvements.

## [1.0.17] - 2026-06-06

- Bug fixes and minor improvements.

## [1.0.16] - 2026-06-06

- Bug fixes and minor improvements.

## [1.0.15] - 2026-06-06

- Bug fixes and minor improvements.

## [1.0.14] - 2026-06-06

- Bug fixes and minor improvements.

## [1.0.13] - 2026-06-06

- Bug fixes and minor improvements.

## [1.0.12] - 2026-06-06

- Bug fixes and minor improvements.

## [1.0.11] - 2026-06-06

- Bug fixes and minor improvements.

## [1.0.10] - 2026-05-11

- Bug fixes and minor improvements.

## [1.0.9] - 2026-05-08

- Bug fixes and minor improvements.

## [1.0.8] - 2026-05-08

## What's new

**Security & sign-in**
- Local data is now encrypted at rest using your device's OS keychain (Windows DPAPI / macOS Keychain). On-disk file looks like base64 gibberish — another user on the same PC can't read it.
- Sign-in is now required every time the app launches by default. Tick "Remember me on this device" to skip the gate on next launch.
- Sign-out moved to a new avatar menu in the top-right of every screen (no longer buried in Settings).

**Cloud sync — now fully automatic**
- Every change you make in Portfolio / Watchlist / Alerts auto-pushes to the cloud 5 seconds after your last edit.
- Every 5 minutes the app pulls the latest cloud state in the background (so your brother-in-law's edits show up on your machine without you doing anything).
- Pending changes flush on app close so nothing is lost.
- "Last synced: 30s ago" shown in the user menu.

**Portfolio — DRIP (Dividend Reinvestment)**
- New DRIP toggle on each holding row. Turns on Dividend Reinvestment Plan tracking for ETFs (SCHD, JEPQ, JEPI, VTI, etc).
- Backfill on enable: scans dividend history since your add-date, credits fractional shares per distribution, recomputes weighted-average cost basis.
- Daily background check picks up new dividends automatically.
- Sync-with-broker button lets you reconcile your in-app share count with SoFi's exact number in one click.

**Portfolio — duplicate handling**
- Buying more of a ticker you already own now merges into a single row with weighted-average cost basis (instead of appearing as two separate rows).
- Existing duplicate rows auto-merge once on next launch.

**UI polish**
- Topbar overlap on smaller windows fixed — labels and pills now shrink gracefully as the window narrows.
- Light mode buttons, inputs, and cards now have proper contrast (no more invisible text on light backgrounds).
- Hero card numbers stay white on dark gradient regardless of theme.
- Fixed: More dropdown menu now opens correctly (was being clipped).

**Build / release flow**
- New `ship:win` script: auto-bumps version, prompts for release notes, builds, and publishes to GitHub Releases in one command.
- Release notes attached to every GitHub Release page.

## [1.0.7] - 2026-05-08

- Portfolio Bug Fix.

## [1.0.6] - 2026-05-08

- Added DRIP toggle for ETF dividend reinvestment
- Fixed topbar overlap on smaller windows
- Improved light mode contrast

