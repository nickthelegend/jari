# Slug

Turns a title into a adress for a web page.

    import { slug } from "./src/slug.js";
    slug("Hello World"); // "hello-world"

It have two rules. Letters gets small, and everything what isn't a letter or a number becomes one line between the words.

## Test it

Run `node --test`. Their is no need to install something.
