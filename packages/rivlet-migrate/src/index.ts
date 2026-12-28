/** Turns Lottie and Rive files into documents for Rivlet. */
import { isRiv, migrateRive } from "./rive.js";
import { migrateLottie } from "./lottie.js";
import type { MigrateOptions, MigrationResult } from "./types.js";

export { inspectRive } from "./rive.js";
export { migrateLottie, migrateRive };
export type { MigrateOptions, MigrationResult, MigrationWarning, RivletDocument, SourceFormat } from "./types.js";

/**
 * Finds out what `input` is and migrates it: `.riv` and `.lottie` files as bytes, and Lottie JSON as
 * bytes, text or an object. Throws when it is none of them, or damaged.
 */
export function migrate(input: Uint8Array | string | object, options: MigrateOptions = {}): MigrationResult {
  if (input instanceof ArrayBuffer) return migrate(new Uint8Array(input), options);
  return input instanceof Uint8Array && isRiv(input) ? migrateRive(input, options) : migrateLottie(input, options);
}
