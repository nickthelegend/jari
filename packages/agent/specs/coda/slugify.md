# slugify

Write an ES module (`solution.mjs`) that exports a function `slugify(text)`.

- Lowercase the text and replace every run of characters that are not `a-z` or `0-9` with a single `-`.
- Accented Latin letters lose their accents first (`"Crème Brûlée"` -> `"creme-brulee"`; use `normalize("NFKD")` and drop combining marks).
- No leading or trailing `-`.
- Return `""` when nothing is left. Throw a `TypeError` if `text` is not a string.
