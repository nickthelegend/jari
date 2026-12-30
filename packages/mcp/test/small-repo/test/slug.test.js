import assert from "node:assert/strict";
import { test } from "node:test";
import { freeSlug, slug } from "../src/slug.js";

test("small letters and lines", () => assert.equal(slug("Hello World"), "hello-world"));
test("no line at the end", () => assert.equal(slug("Really?"), "really"));
test("the second one is 2", () => assert.equal(freeSlug("News", ["news"]), "news-2"));
