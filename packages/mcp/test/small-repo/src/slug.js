/** "Hello World" → "hello-world" */
export function slug(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

/** A slug nobody has taken yet: "news", "news-2", "news-3" … */
export function freeSlug(title, taken) {
  const first = slug(title);
  let n = 1;
  let s = first;
  while (taken.includes(s)) {
    s = `${first}-${n}`;
    n++;
  }
  return s;
}
