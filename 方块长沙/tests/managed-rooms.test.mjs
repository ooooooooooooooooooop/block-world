import assert from 'node:assert/strict';
import {generateKeyPairSync, randomBytes, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {listenCity} from '../server/city/start-city.mjs';
import {createManagedRooms} from '../server/city/managed-rooms.mjs';
import {confirmCommunityEndpoint, createEntryAttempts, createEntryIntent, entryInvitation, parseCommunityEndpoint,
  parseEntryIntent, revokeCommunityConfirmation} from '../src/entry-intent.mjs';
import {connectCity, prepareEntryConnection, probeCityServer} from '../src/online-client.mjs';
import {createInvitationSession, createRoomClient, isInviteId, isRoomPasscode, roomInvitationLink} from '../src/room-invitation.mjs';

const city = {id: 'changsha', packVersion: '1.0.0', networkHash: 'ab'.repeat(32)};
const cityFields = {cityId: city.id, packVersion: city.packVersion, networkHash: city.networkHash};
const inviteId = randomBytes(16).toString('base64url');
const endpoint = 'wss://city.community.net/city';

test('room expiry, quotas, retry, owner credentials and independent rotation', () => {
  let time = 1_000_000;
  let active = 0;
  const rooms = createManagedRooms({audience: 'wss://play.wurank.top/city',
    catalog: new Map([[city.id, new Map([[city.packVersion, city.networkHash]])]]),
    maxRooms: 1, now: () => time, occupancy: () => ({active, total: active})});
  const make = (method, path, body, credentials = {}) =>
    rooms.handle({method, path, body, peer: 'local', ...credentials});
  const config = {requestId: randomUUID(), ...cityFields, spawnChoice: 'pozi'};
  const created = make('POST', '/api/rooms', config);
  assert.equal(created.status, 201);
  const {roomId, ownerToken, inviteId, passcode} = created.body;
  assert.ok(isInviteId(inviteId));
  assert.ok(isRoomPasscode(passcode));
  assert.deepEqual(make('POST', '/api/rooms', config), created);
  assert.equal(make('POST', '/api/rooms', {...config, spawnChoice: 'wuyi'}).body.code, 'ROOM_REQUEST_CONFLICT');
  assert.equal(make('POST', '/api/rooms', {...config, requestId: randomUUID()}).body.code, 'ROOM_LIMIT');
  const auth = {subject: created.subject, authorization: 'Bearer ' + ownerToken};
  const path = '/api/rooms/' + roomId;
  assert.equal(make('GET', path, null, {subject: created.subject}).status, 403);
  assert.equal(make('GET', path, null, auth).body.count, 0);
  const redeem = (credential, requestId = randomUUID()) => make('POST', '/api/rooms/redeem', {requestId, ...credential});
  const attempt = randomUUID();
  const pending = redeem({inviteId}, attempt);
  assert.deepEqual(redeem({inviteId}, attempt), pending);
  assert.equal(pending.body.spawnChoice, 'pozi');
  const newInvite = make('POST', path + '/rotate', {kind: 'invite'}, auth).body;
  assert.notEqual(newInvite.inviteId, inviteId);
  assert.equal(newInvite.passcode, passcode);
  assert.equal(redeem({inviteId}).body.code, 'ROOM_EXPIRED');
  assert.equal(rooms.inspect({...pending.body}, pending.subject).code, 'ROOM_EXPIRED');
  const codeAttempt = randomUUID();
  const viaCode = redeem({passcode}, codeAttempt);
  assert.equal(viaCode.status, 200);
  time += 60_000;
  assert.equal(rooms.inspect(viaCode.body, viaCode.subject).code, 'ROOM_EXPIRED');
  assert.notEqual(redeem({passcode}, codeAttempt).body.admission, viaCode.body.admission);
  const newCode = make('POST', path + '/rotate', {kind: 'passcode'}, auth).body;
  assert.notEqual(newCode.passcode, passcode);
  assert.equal(newCode.inviteId, newInvite.inviteId);
  assert.equal(redeem({passcode}).body.code, 'ROOM_EXPIRED');
  time += 19 * 60_000;
  assert.equal(make('GET', path, null, auth).body.code, 'ROOM_EXPIRED');
  assert.equal(make('POST', '/api/rooms', config).body.code, 'ROOM_EXPIRED');
  const second = make('POST', '/api/rooms', {...config, requestId: randomUUID()});
  active = 1;
  time += 21 * 60_000;
  assert.ok(rooms.inspect({admission: ''}, second.subject).code);
  assert.equal(rooms.isOpen(second.body.roomId), true);
  time = second.body.expiresAt;
  rooms.sweep();
  assert.equal(rooms.isOpen(second.body.roomId), false);
});

test('city HTTP mounts same-origin room routes with bounded bodies and a private session cookie', async t => {
  const origin = 'https://play.wurank.top';
  const {publicKey} = generateKeyPairSync('ed25519');
  const gateway = await listenCity({port: 0, directory: {changsha: cityFields}, enabledCities: city.id,
    expectedAudience: origin.replace('https:', 'wss:') + '/city', publicKeyPem: publicKey,
    allowedOrigins: [origin], managedRooms: true});
  t.after(() => gateway.close());
  const base = 'http://127.0.0.1:' + gateway.port;
  const config = JSON.stringify({requestId: randomUUID(), ...cityFields});
  const create = (headers, body = config) => fetch(base + '/api/rooms', {method: 'POST', body, headers});
  const headers = {Origin: origin, 'Content-Type': 'application/json'};
  assert.equal((await create({'Content-Type': 'application/json'})).status, 403);
  assert.equal((await create({...headers, 'Sec-Fetch-Site': 'cross-site'})).status, 403);
  assert.equal((await create(headers, 'x'.repeat(2049))).status, 413);
  assert.equal((await create(headers, 'null')).status, 400);
  const created = await create(headers);
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('cache-control'), 'no-store');
  const cookie = created.headers.get('set-cookie');
  assert.match(cookie, /^__Host-city-room=[\w.-]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=86400; Secure$/);
  const data = await created.json();
  assert.deepEqual(await (await create(headers)).json(), data);
  const roomClient = createRoomClient({fetcher: (path, init) => fetch(base + path, {...init,
    headers: {...init.headers, Origin: origin, Cookie: cookie.split(';')[0]}})});
  const admission = await roomClient.redeem({inviteId: data.inviteId});
  assert.equal(admission.roomId, data.roomId);
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/city',
    {headers: {Origin: origin, Cookie: cookie.split(';')[0]}});
  t.after(() => ws.close());
  const reply = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => ws.send(JSON.stringify({v: 2, type: 'hello', ...cityFields, admission: admission.admission})));
    ws.addEventListener('message', ({data: message}) => resolve(JSON.parse(message)), {once: true});
    ws.addEventListener('error', () => reject(new Error('City WebSocket failed')), {once: true});
  });
  assert.equal((await reply).roomId, data.roomId);
  assert.equal((await roomClient.status(data)).capacity, 8);
  assert.equal((await roomClient.status(data)).count, 1);
  assert.equal((await roomClient.close(data)).ok, true);
  await assert.rejects(roomClient.redeem({passcode: data.passcode}), {code: 'ROOM_EXPIRED'});
});

test('entry parsing scrubs links, resumes only same-origin invitations and makes callbacks single-use', () => {
  const saved = new Map();
  let time = 0;
  const origin = 'https://play.wurank.top';
  const session = createInvitationSession({storage: {getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value),
    removeItem: key => saved.delete(key)}, origin, now: () => time});
  const replaced = [];
  const parse = query => parseEntryIntent(origin + '/' + query, {session, replaceUrl: url => replaced.push(url)});
  assert.equal(parse('').target.type, 'local');
  assert.equal(roomInvitationLink(inviteId), origin + '/?room=' + inviteId);
  const invite = parse('?room=' + inviteId + '&lang=zh#home');
  assert.deepEqual(invite.target, {type: 'invitation'});
  assert.deepEqual(entryInvitation(invite), {inviteId});
  assert.equal(replaced.at(-1), '/?lang=zh#home');
  const state = session.beginReturn();
  assert.equal(parse('').target.type, 'local');
  assert.equal(session.finishReturn(state), inviteId);
  assert.equal(parse('').target.type, 'invitation');
  assert.equal(session.finishReturn(state), null);
  assert.throws(() => parse('?room=' + inviteId + '&%72oom=' + inviteId), {code: 'INVALID_ENTRY_LINK'});
  assert.throws(() => parse('?room=' + inviteId + '&server=' + encodeURIComponent(endpoint)), {code: 'INVALID_ENTRY_LINK'});
  assert.throws(() => parse('?offline=1&offline=1'), {code: 'INVALID_ENTRY_LINK'});
  assert.throws(() => parse('?room=%2541' + inviteId.slice(1)), {code: 'INVALID_ROOM_INVITATION'});
  assert.equal(parse('?room=' + inviteId + '&offline=1').target.type, 'local');
  assert.equal(parse('?server=' + encodeURIComponent(endpoint)).target.confirmation, undefined);
  parse('?room=' + inviteId);
  time += 10 * 60_000;
  assert.equal(parse('').target.type, 'local');
});

test('community confirmation binds canonical endpoint and prevents probes, sockets and ticket requests before a gesture', async t => {
  for (const value of ['ws://public.net/city', 'wss://user@public.net/city', 'wss://public.net/city?', 'wss://public.net/city#',
    'wss://public.net/other/../city', 'wss://public.net/%63ity', 'wss://foo.local/city', 'wss://foo.home.arpa/city',
    'wss://127.1/city', 'wss://192.168.0.1/city', 'wss://0x7f000001/city', 'wss://[::1]/city', 'wss://public.net:444/city']) {
    assert.throws(() => parseCommunityEndpoint(value), {code: 'INVALID_COMMUNITY_ENDPOINT'});
  }
  assert.equal(parseCommunityEndpoint('wss://示例.net:443/city').host, 'xn--fsq092h.net');
  let sockets = 0;
  t.mock.method(globalThis, 'WebSocket', function () { sockets++; });
  const attempts = createEntryAttempts();
  const intent = createEntryIntent({target: {type: 'community', endpoint}});
  const attempt = attempts.start(intent);
  const requestOfficialTicket = () => assert.fail('community must never request a ticket');
  await assert.rejects(prepareEntryConnection({attempt, city, requestOfficialTicket}), {code: 'CONFIRM_CITY_HOST'});
  await assert.rejects(probeCityServer(endpoint), {code: 'CONFIRM_CITY_HOST'});
  assert.throws(() => connectCity({endpoint, entryKind: 'community', confirmedHost: 'city.community.net'}),
    {code: 'CONFIRM_CITY_HOST'});
  assert.throws(() => confirmCommunityEndpoint(endpoint, new Event('click')), {code: 'CONFIRM_CITY_HOST'});
  assert.equal(sockets, 0);
  // Browser-facing behavior is tested with a stand-in for the trusted click event.
  const confirmation = confirmCommunityEndpoint(endpoint, {type: 'click', isTrusted: true});
  const confirmed = createEntryIntent({target: {type: 'community', endpoint, confirmation}});
  const next = attempts.start(confirmed);
  assert.equal(attempt.active(), false);
  const options = await prepareEntryConnection({attempt: next, city, requestOfficialTicket});
  assert.equal(options.confirmedHost, 'city.community.net');
  assert.throws(() => connectCity({...options, endpoint: 'wss://second.community.net/city'}), {code: 'CONFIRM_CITY_HOST'});
  revokeCommunityConfirmation(confirmation);
  assert.throws(() => connectCity(options), {code: 'CONFIRM_CITY_HOST'});
  assert.equal(sockets, 0);
  attempts.cancel();
  await assert.rejects(prepareEntryConnection({attempt: next, city}), {name: 'AbortError'});
});
