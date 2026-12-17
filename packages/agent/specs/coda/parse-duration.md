# parseDuration

Write an ES module (`solution.mjs`) that exports a function `parseDuration(text)`.

- `text` is a duration such as `"45s"`, `"90m"`, `"1h30m"`, `"2h 5m 10s"` or `"1d"`.
- Units: `d` (86400 s), `h` (3600 s), `m` (60 s), `s` (1 s). Each part is a whole number followed by its unit.
- Parts come in descending unit order (d, h, m, s), each unit at most once. Spaces between parts are allowed; leading and trailing spaces are ignored. Units are lowercase only.
- Return the total number of seconds as an integer.
- Throw a `RangeError` for anything else: an empty string, a missing number or unit, an unknown or uppercase unit, a repeated unit, units out of order, a negative or fractional number, or a value that is not a string.
- No dependencies, no I/O, no network.
