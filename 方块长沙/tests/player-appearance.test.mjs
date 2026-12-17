import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PLAYER_APPEARANCE, PLAYER_APPEARANCE_OPTIONS, normalizePlayerAppearance,
  encodePlayerAppearance, decodePlayerAppearance,
} from '../src/player-appearance.mjs';
import {validateClientMessage,PROTOCOL_VERSION} from '../src/room-protocol.mjs';

test('the default avatar code and field order are stable', () => {
  assert.deepEqual(DEFAULT_PLAYER_APPEARANCE,{
    eyeShape:0,eyeSpacing:0,mouthShape:0,skinTone:0,hairStyle:0,hairColor:0,shirtColor:0,
  });
  assert.equal(encodePlayerAppearance(), 'p1-0000000');
  const chosen={eyeShape:1,eyeSpacing:2,mouthShape:0,skinTone:3,hairStyle:4,hairColor:5,shirtColor:1};
  assert.equal(encodePlayerAppearance(chosen),'p1-1203451');
  const payload={v:PROTOCOL_VERSION,type:'join',roomCode:'FACES',name:'旅人',avatar:'p1-1203451'};
  assert.equal(validateClientMessage(payload)?.avatar,payload.avatar);
  assert.deepEqual(decodePlayerAppearance(payload.avatar),chosen);
});

test('every supported index round trips and out-of-range fields reset individually', () => {
  for (const [field,options] of Object.entries(PLAYER_APPEARANCE_OPTIONS)) {
    for (const choice of options.keys()) {
      const value={...DEFAULT_PLAYER_APPEARANCE,[field]:choice};
      const code=encodePlayerAppearance(value);
      assert.ok(code.length<=32);
      assert.deepEqual(decodePlayerAppearance(code),value);
    }
    for (const invalid of [-1,options.length,1.2,NaN,Infinity,'1',false,null]) {
      assert.equal(normalizePlayerAppearance({[field]:invalid})[field],0);
    }
  }
  assert.deepEqual(normalizePlayerAppearance({eyeShape:1,hairStyle:99,ignored:4}),{...DEFAULT_PLAYER_APPEARANCE,eyeShape:1});
  assert.deepEqual(normalizePlayerAppearance(Object.create({eyeShape:1})),DEFAULT_PLAYER_APPEARANCE);
});

test('missing, legacy, unsupported and malformed codes resolve to the default appearance', () => {
  for (const code of [undefined,null,1,'','traveler','p2-1203451','p1-1203491','p1-123','p1-12034510','p1-1203451\n']) {
    assert.deepEqual(decodePlayerAppearance(code),DEFAULT_PLAYER_APPEARANCE);
  }
});
