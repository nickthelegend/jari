/** No test may touch the owner's real folder: every one starts in a new, empty one of its own. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARI_LOCAL_DIR = mkdtempSync(join(tmpdir(), "jari-test-"));
