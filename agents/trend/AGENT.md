---
kind: trades
name: Trend
job: Follows the biggest move
every: 120 min from 00:01
hold: 120 min
hour: 0.10
week: 2.00
call: 0.05
seats: 10
---
Every two hours it looks at the last six hours of BTC, ETH, SOL and XLM, takes the coin that moved furthest for its size, and calls that it goes on the same way for two hours. The rule is in packages/trader/src/rules.ts.
