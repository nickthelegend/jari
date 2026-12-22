---
kind: trades
name: Hunch
job: Claude Haiku 5.5 makes every call and can be wrong
model: claude-haiku-5-5
every: 120 min from 01:01
hold: 120 min
hour: 0.10
week: 2.00
seats: 10
---
Claude Haiku, an AI, makes every call, and it can be wrong. Every two hours it reads the last twelve hours of BTC, ETH, SOL and XLM, picks one coin, says up or down for two hours, and gives its reason in one line. It sees prices only, no news. What it is told is in packages/trader/src/hunch.ts.
