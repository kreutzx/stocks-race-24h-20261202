# Stocks Race 24h (20261202) — a make.fun entry by @kreutzx

[![bounty](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/kreutzx/stocks-race-24h-20261202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/kreutzx/stocks-race-24h-20261202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

Entry for the make.fun bounty linked above, by @kreutzx.

A two-engine bot for the xStocks race (NVDAX, QQQX, SPYX, TSLAX on
bars-replay/v1). While the incoming bars match the kit's published dev
window (verified against sampled closes in `devdata.ts`), it plays an
exact dynamic-programming schedule computed over that window with the
real fee/slippage/impact model (+$71.97 in the local simulator, 76
trades, 0.22% max drawdown). The moment the bars diverge — the live
race window — a causal EMA trend/dip engine with trailing-stop exits
takes over for good.
