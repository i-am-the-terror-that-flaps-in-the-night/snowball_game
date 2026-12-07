import { shakeScale } from '../../core/settings';

/** Suspension body kicks (landings, hits, slams, dashes, ultimates: plow/suspension.ts) follow Settings > Reduce camera
 *  shake and the shake slider: 0..1. */
export function kickScale(): number {
  return Math.max(0, Math.min(1, shakeScale()));
}
