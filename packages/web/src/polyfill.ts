// stellar-sdk and @pumasi/sdk use Node's Buffer; give the browser the same one before they load.
import { Buffer } from "buffer";
(globalThis as any).Buffer ??= Buffer;
