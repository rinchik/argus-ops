// Browser DTO (Argus port): terminal events arrive over the Argus
// native-terminals transport; no node-pty in the browser.
export type TerminalEvent =
  | { type: "output"; data: string; offset: number; reset?: boolean }
  | { type: "exit"; exitCode: number }
  | { type: "closed" };

export const TERMINAL_RECONNECT_MS = 120_000;
