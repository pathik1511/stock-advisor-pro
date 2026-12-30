# Changelog

All notable changes to Stock Advisor Pro.

## [1.0.26] - 2026-12-30

### Important fix: cloud sync
- Signing in could replace newer data on your computer with an older cloud copy, and edits were not uploaded automatically. Now the newest change wins, edits upload a few seconds after you make them, and a backup is kept on your computer before each download
- Update every computer you use, so an older version doesn't upload old data

### New
- Timeframe buttons on every chart that shows prices or values over time: months (1M, 3M, 6M), year to date (YTD), and years up to 5Y
- Technicals: the price, RSI and MACD charts each have their own timeframe, from 1 day to all history, plus one control that changes all three
- Dashboard: the second chart now shows how each portfolio actually did over the period you pick
- Portfolio: timeframes for the value chart, allocation ring and trend column
- Watchlist, Screener and Recommendations: timeframes for the small trend charts
- Options: pick any date from today to expiry on the payoff chart and see profit or loss on that day, not only at expiry
- Options: position Greeks (Delta, Gamma, Theta, Vega) in the strategy builder

### New look
- The number that matters most now leads each page. The Dashboard opens with your current value and today's change
- Consistent text sizes and spacing on every page
- Glass-style layers, with a soft background light that turns green or red with your day
- Easier-to-read text, checkboxes and dropdowns in light and dark mode

### Improved
- Removed the 10Y, 20Y and 30Y Dashboard projections, and replaced the "Time horizon (years)" box with timeframe buttons
- Indicators are filled in from the first day shown on short timeframes

### Fixed
Numbers that were wrong
- Dashboard projections were too pessimistic, and the "median" line was really the average
- Screener: daily change showed 100 times too small and debt/equity 100 times too large
- Technicals: the MACD signal line was wrong at the start, and RSI for a flat price is now 50
- Broker import: the sale fee was counted more than once when a sale covered several purchases

Things that didn't work
- Broker import: Fidelity files imported no trades, and Questrade files never imported
- Screener: the Universe dropdown did nothing, and three Sector choices never matched
- Alerts: the Chart button always opened AAPL
- Watchlist: clicking the Buy price opened "Add to portfolio" for the wrong stock
- Recommendations: changing options during a scan got it stuck, and top picks never showed their news
- Technicals: analyst price targets never appeared for most stocks, and the page could stay on "Loading"
- Settings: choosing Canada showed "United States"
- Reports: large PDF reports crashed
- Switching pages quickly could show the wrong page
- Pressing Esc in a dialog left the app thinking it was still open
- Year-to-date charts are no longer blank in the first days of January
- The 1D chart no longer splits the trading day in time zones far from New York
- Mac: the app no longer asks for the keychain password after each update, or fails to open without it. If you have data from an older version, it asks once whether to unlock it

### Behind the scenes
- Added an automated test suite covering every function in the app's interface code

## [1.0.25] - 2026-12-30

### New
- Roll option positions in the paper account: move any strategy to a new expiry or new strikes in one step, and see the net credit or debit, new break-even and best/worst case before you confirm
- New Chain tab inside Options: look up any ticker's options without going through Technicals
- Implied volatility (IV) for contracts in the options chain and strategy builder
- Historic IV chart with 1M, 3M, 6M and 1Y views, next to how much the stock actually moved
- Notes on stocks, options and paper trades. Paper trade notes stay with the position when you roll or close it
- Export for AI: copy or save your positions, notes and trade history. Trades imported from broker statements are never included
- Research Agent can use your notes and trade history if you turn it on (off by default)
- The paper account can now hold shares, so covered calls work
- Close button for real options, which records the result in Realized P&L and can be undone

### Improved
- Paper account shows one row per strategy. Click it to see the individual legs
- Account equity now shows how it adds up: starting cash, closed trades and open positions
- The strategy builder uses real listed strikes, expiries and prices instead of estimates
- Timeframe buttons on the Dashboard and Optimizer charts
- Paper prices refresh every minute while the page is open (market data is about 15 minutes delayed)
- Expired paper options settle automatically at the stock's closing price on expiry day
- Win rate counts a multi-leg strategy as one trade

### Fixed
- Account equity was too high when you had sold options
- Closing a paper option position did nothing
- Max profit and max loss sometimes said "Unlimited" when they were not
- Expiry dates in the options chain showed one day early in North America
- Real options now use live prices when available, instead of ignoring time value
- Totals for real options were wrong when you had sold options
- Syncing your share count with your broker did nothing
- Live percent changes on the Dashboard and Watchlist showed 100 times too small
- Missing company logos showed a broken image
- Selected timeframe button was hard to see in light mode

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

