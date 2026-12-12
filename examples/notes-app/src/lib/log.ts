// SPDX-License-Identifier: MIT

/**
 * @file Writes one structured log line per event.
 *
 * @control EX-LOG-01 implements
 */

type Fields = Record<string, string | number | boolean>;

// CONVENTION: pass ids, kinds and counts only, never note text or email addresses.
export function log(event: string, fields: Fields = {}): void {
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
}
