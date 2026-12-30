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
