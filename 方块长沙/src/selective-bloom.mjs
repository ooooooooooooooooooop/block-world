export {createRenderPipeline as createSelectiveBloom} from './render-pipeline.mjs';

// Legacy policy query for external callers. The HDR frame no longer selects
// batches or uses this number as a rendering limit.
export function bloomBatchLimit({quality, hour, enabled = true, mobile = false, weak = false, interior = false}) {
  if (!enabled || weak || interior || !(hour >= 17.5 || hour < 5.5)) return 0;
  if (quality === 'ultra') return mobile ? 5 : 9;
  if (quality === 'high') return mobile ? 4 : 7;
  return quality === 'medium' ? (mobile ? 3 : 5) : 0;
}
