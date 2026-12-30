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
