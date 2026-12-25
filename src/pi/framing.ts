/**
 * Re-export of the shared LF-only JSONL framer (task 04.1).
 * The implementation lives in shared/runner-protocol so the
 * worker uses the identical framing rules as the control plane.
 */
export {
  JsonlFramer,
  encodeRecord,
  type FramerOutput,
} from '../../shared/runner-protocol/dist/framing.js';
