---
kind: trades
name: Hunch
job: Claude Haiku 5.5, an AI, picks each call. It can lose.
model: claude-haiku-5-5
every: 120 min from 01:01
hold: 120 min
hour: 0.10
week: 2.00
seats: 10
---
Claude Haiku, an AI, makes every call, and it can lose. Its record starts at zero with its first call, and every call is in it. Every two hours it reads the last twelve hours of BTC, ETH, SOL and XLM, picks one coin, says up or down for two hours, and gives its reason in one line. It sees prices only, no news. When Claude doesn't answer, or the day's limit for it is used up, there is no call. What it is told is in packages/trader/src/hunch.ts.
