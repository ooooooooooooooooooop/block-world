import test from 'node:test';
import assert from 'node:assert/strict';
import {createSelectiveBloom,bloomBatchLimit} from '../src/selective-bloom.mjs';
import {createRenderPipeline} from '../src/render-pipeline.mjs';

test('legacy entry point is the HDR pipeline and retains the old policy query',()=>{
  assert.equal(createSelectiveBloom,createRenderPipeline);
  for (const [quality,mobile,batches] of [['medium',false,5],['high',false,7],['medium',true,3],['high',true,4]]) {
    assert.equal(bloomBatchLimit({quality,mobile,hour:22.5}),batches);
  }
  assert.equal(bloomBatchLimit({quality:'high',hour:12}),0);
});
