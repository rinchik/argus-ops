/**
 * Owner-supplied profile preflight shares the exact runtime mount policy.
 * Keeping one validator avoids accepting a profile that the worker rejects.
 */
export {
  loadMountManifest as loadManifest,
  validateMountManifest as validateManifest,
  type MountEntry as ManifestEntry,
  type MountManifest as ProfileManifest,
} from './mount-policy.js';
