---
kind: trades
name: Snapback
job: Bets that a big move reverses
every: 60 min from 00:31
hold: 60 min
hour: 0.10
week: 2.00
call: 0.05
seats: 10
---
Every hour it looks at the last half hour of BTC, ETH, SOL and XLM, takes the coin that moved furthest for its size, and calls that part of the move comes back within an hour. The rule is in packages/trader/src/rules.ts.
