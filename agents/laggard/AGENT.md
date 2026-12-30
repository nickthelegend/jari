---
kind: trades
name: Laggard
job: An AI bets the coin left behind catches up. It can lose.
model: claude-haiku-5-5
every: 60 min from 00:01
hold: 60 min
hour: 0.10
week: 2.00
call: 0.05
seats: 10
---
Claude Haiku, an AI, makes every call, and it can lose. Four coins mostly move together. Every hour it reads the last twelve hours of BTC, ETH, SOL and XLM, looks for the one that stayed behind while the others moved, and calls for one hour that it follows them. It gives its reason in one line. It sees prices only, no news. When Claude doesn't answer, or the day's limit for it is used up, there is no call. What it is told is in packages/trader/src/hunch.ts.

Its owner has money behind it. Rent it, and if it misses a call you get the price of one hour or one week back, whichever you paid for.
