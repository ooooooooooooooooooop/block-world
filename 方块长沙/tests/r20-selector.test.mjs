import test from 'node:test';
import assert from 'node:assert/strict';
import {selectStreetLife} from '../src/street-life-selector.mjs';

const job = Object.freeze({
  id: 'b', name: '巷口跑腿', walkable: true, ready: false, distanceM: 850, rewardYuan: 4.75,
});
const shop = Object.freeze({
  id: 'b', name: '街角小店', distanceM: 30, item: '豆浆', priceYuan: 2.5,
});

test('空快照、非法容器与无效记录不占位', () => {
  for (const snapshot of [undefined, null, false, 1, 'bad', {}, {offers: {}, places: 'bad'},
    {offers: [null, {}, 1, {...job, id: ' '}, {...job, ready: 'false'}],
      places: [null, {}, false, {...shop, name: ' '}, {...shop, id: 0}]}]) {
    assert.deepEqual(selectStreetLife(snapshot), {offer: null, place: null});
  }
});

test('无单仍可选店，远单保留真实距离、不可取状态与原报酬', () => {
  assert.deepEqual(selectStreetLife({offers: [], places: [shop]}), {offer: null, place: shop});
  assert.deepEqual(selectStreetLife({offers: [job]}), {offer: job, place: null});
});

test('步行资格必须明确，排除预付、过期与报酬无效的单', () => {
  const invalid = [{walkable: false}, {walkable: 1}, {requiresPayment: true},
    {upfrontYuan: 1}, {expired: true}, {rewardYuan: -1}, {rewardYuan: NaN},
    {rewardYuan: Infinity}, {rewardYuan: '5'}, {rewardYuan: null}];
  const offers = invalid.map(fields => ({...job, ready: true, ...fields}));
  assert.equal(selectStreetLife({offers}).offer, null);
  assert.deepEqual(selectStreetLife({offers: [...offers, job]}).offer, job);
});

test('可取优先，同状态取直线最近，店铺独立按直距选取', () => {
  const ready = {...job, ready: true, distanceM: 8};
  const offers = [{...job, distanceM: 0}, {...ready, id: 'a', distanceM: 9}, ready];
  const places = [shop, {...shop, id: 'z', distanceM: 0}];
  assert.deepEqual(selectStreetLife({offers, places}), {offer: ready, place: places[1]});
});

test('同距按稳定 ID 选取，不受数组顺序影响，不修改冻结输入', () => {
  for (const reversed of [false, true]) {
    const pair = row => Object.freeze(reversed ? [{...row, id: 'c'}, row] : [row, {...row, id: 'c'}]);
    const snapshot = Object.freeze({offers: pair(job), places: pair(shop)});
    assert.deepEqual(selectStreetLife(snapshot), {offer: job, place: shop});
  }
});

test('缺价或缺商品只保留店名与定位信息，零价不等于缺价', () => {
  for (const priceYuan of [undefined, null, -1, NaN, Infinity, '2']) {
    const {place} = selectStreetLife({places: [{...shop, priceYuan}]});
    assert.deepEqual(place, {id: shop.id, name: shop.name, distanceM: 30});
  }
  assert.equal(selectStreetLife({places: [{...shop, item: ''}]}).place.priceYuan, undefined);
  assert.equal(selectStreetLife({places: [{...shop, priceYuan: 0}]}).place.priceYuan, 0);
});

test('未知直距排在同状态已知距离之后，单独出现时不冒充附近', () => {
  for (const distanceM of [undefined, null, NaN, Infinity, -1, '0']) {
    const offer = {...job, id: 'a', distanceM};
    const place = {...shop, id: 'a', distanceM};
    assert.deepEqual(selectStreetLife({offers: [offer, job], places: [place, shop]}),
      {offer: job, place: shop});
    const result = selectStreetLife({offers: [offer], places: [place]});
    assert.equal(result.offer.distanceM, null);
    assert.equal(result.place.distanceM, null);
  }
});
