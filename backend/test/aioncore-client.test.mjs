import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AionCoreClient, CoreRequestError } from '../executors/aioncore-client.mjs';

const password = 'synthetic-login-password', token = 'synthetic-access-credential', csrf = 'synthetic-csrf-cookie';
const json = (res, value, status = 200, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(value)); };
async function fixture(t, handler, options = {}) {
  const calls = [], records = [];
  const server = http.createServer(async (req, res) => {
    let text = ''; for await (const chunk of req) text += chunk;
    const call = { route: req.url, method: req.method, headers: req.headers, body: text ? JSON.parse(text) : undefined }; calls.push(call);
    if (req.url === '/login') return json(res, { success: true, token }, 200, { 'Set-Cookie': ['aionui-csrf-token=' + csrf + '; Path=/; SameSite=Strict', 'aionui-session=synthetic-unused-session; HttpOnly'] });
    await handler(call, res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const client = new AionCoreClient({ origin, record: e => records.push(e), ...options });
  return { client, origin, calls, records };
}

test('Core uses authenticated CSRF requests; one-time approval and returned data keep secrets private', async t => {
  const f = await fixture(t, (call, res) => json(res, { success: true, data: { items: ['safe'], password, runtime_token: 'synthetic-runtime-secret', content: 'Bearer ' + token } }));
  assert.throws(() => f.client.confirm('conversation', 'call', { msgId: 'msg', optionId: 'allow_always' }), { code: 'CORE_INPUT' });
  await assert.rejects(f.client.listTeams(), { code: 'CORE_AUTH_REQUIRED', outcome: 'not_sent' });
  assert.deepEqual(await f.client.login({ password }), { connected: true });
  const result = await f.client.confirm('conversation', 'call', { msgId: 'msg:1', optionId: 'allow-once' });
  const call = f.calls.at(-1);
  assert.equal(call.headers.authorization, 'Bearer ' + token);
  assert.equal(call.headers['x-csrf-token'], csrf); assert.equal(call.headers.cookie, 'aionui-csrf-token=' + csrf);
  assert.deepEqual(call.body, { msg_id: 'msg:1', data: 'allow-once', always_allow: false });
  assert.equal(result.runtime_token, '[REDACTED]');
  for (const secret of [password, token, csrf, 'synthetic-runtime-secret']) assert.equal(JSON.stringify({ result, client: f.client, status: f.client.status, records: f.records }).includes(secret), false);
  f.client.disconnect(); assert.equal(f.client.status.connected, false);
});

test('a committed mutation with a dropped response is unknown and is never automatically resubmitted', async t => {
  let committed = 0;
  const f = await fixture(t, (call, res) => { committed++; res.socket.destroy(); });
  await f.client.login({ password });
  await assert.rejects(f.client.sendTeamMessage('team', { content: 'synthetic task' }), error => error instanceof CoreRequestError && error.code === 'CORE_TRANSPORT' && error.outcome === 'unknown');
  assert.equal(committed, 1); assert.equal(f.calls.filter(c => c.route.endsWith('/messages')).length, 1);
});
test('deployment registration uses authenticated fixed routes and does not retry a lost creation acknowledgement',async t=>{
 const f=await fixture(t,(call,res)=>{assert.equal(call.headers['x-csrf-token'],csrf);if(call.route==='/api/agents/custom')return json(res,{success:true,data:{id:'synthetic-agent'}});res.socket.destroy();});
 await f.client.login({password});assert.deepEqual(await f.client.createAgent({name:'synthetic'}),{id:'synthetic-agent'});
 await assert.rejects(f.client.createAssistant({agent_id:'synthetic-agent'}),{outcome:'unknown'});
 assert.equal(f.calls.filter(c=>c.route==='/api/agents/custom').length,1);assert.equal(f.calls.filter(c=>c.route==='/api/assistants').length,1);
});

test('expired authentication is not refreshed and upstream errors do not echo credentials', async t => {
  const f = await fixture(t, (call, res) => json(res, { error: { message: password + ' ' + token } }, 401));
  await f.client.login({ password });
  await assert.rejects(f.client.createTeam({ name: 'synthetic' }), error => error.code === 'CORE_AUTH_EXPIRED' && error.statusCode === 401 && error.outcome === 'rejected' && !JSON.stringify(error).includes(token) && !error.message.includes(password));
  assert.equal(f.client.status.connected, false);
  await assert.rejects(f.client.listTeams(), { code: 'CORE_AUTH_REQUIRED' });
  assert.equal(f.calls.filter(c => c.route === '/login').length, 1);
});

test('redirects cannot forward credentials or a task to another server', async t => {
  let escaped = 0;
  const other = http.createServer((req, res) => { escaped++; res.end('{}'); });
  await new Promise(r => other.listen(0, '127.0.0.1', r));
  t.after(async () => { other.closeAllConnections(); await new Promise(r => other.close(r)); });
  const f = await fixture(t, (call, res) => { res.writeHead(307, { Location: 'http://127.0.0.1:' + other.address().port + '/leak' }); res.end(); });
  await f.client.login({ password });
  await assert.rejects(f.client.createTeam({ name: 'synthetic' }), { code: 'CORE_REDIRECT', outcome: 'unknown' });
  assert.equal(escaped, 0);
});

test('timeout, explicit cancellation and disconnect stop waiting without claiming rollback', async t => {
  const f = await fixture(t, () => {}, { timeoutMs: 100 });
  await f.client.login({ password });
  await assert.rejects(f.client.createTeam({}), { code: 'CORE_ABORTED', outcome: 'unknown' });
  const before = f.calls.length;
  await assert.rejects(f.client.createTeam({}, { signal: AbortSignal.abort() }), { code: 'CORE_ABORTED', outcome: 'not_sent' });
  assert.equal(f.calls.length, before);
  const waiting = f.client.listTeams(); f.client.disconnect();
  await assert.rejects(waiting, { code: 'CORE_ABORTED' });
  assert.equal(f.client.status.activeRequests, 0); assert.equal(f.client.status.connected, false);
});

test('bounded and malformed responses fail without a mutation retry', async t => {
  const f = await fixture(t, (call, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(call.route.endsWith('/messages') ? '{invalid' : JSON.stringify({ success: true, data: 'x'.repeat(600) })); }, { responseLimit: 300 });
  await f.client.login({ password });
  await assert.rejects(f.client.listTeams(), { code: 'CORE_RESPONSE_LIMIT', outcome: 'read_failed' });
  await assert.rejects(f.client.sendTeamMessage('team', { content: 'test' }), { code: 'CORE_PROTOCOL', outcome: 'unknown' });
  assert.equal(f.calls.filter(c => c.route.endsWith('/messages')).length, 1);
});

test('a delayed login response cannot resurrect a disconnected client', async () => {
  let release;
  const client = new AionCoreClient({ origin: 'http://127.0.0.1:1234', fetchImpl: () => new Promise(r => { release = r; }) });
  const loggingIn = client.login({ password }); client.disconnect();
  release(new Response(JSON.stringify({ success: true, token }), { headers: { 'Set-Cookie': 'aionui-csrf-token=' + csrf } }));
  await assert.rejects(loggingIn, { code: 'CORE_DISCONNECTED' }); assert.equal(client.status.connected, false);
});

test('remote configuration, path injection, request option overrides and oversized input are rejected before dispatch', async t => {
  for (const origin of ['https://127.0.0.1:1234', 'http://localhost:1234', 'http://example.com:1234', 'http://127.0.0.1:1234/private', 'http://name:secret@127.0.0.1:1234']) assert.throws(() => new AionCoreClient({ origin }), { code: 'CORE_CONFIG' });
  const f = await fixture(t, (call, res) => json(res, { success: true }), { requestLimit: 100 });
  await f.client.login({ password });
  assert.throws(() => f.client.getTeam('../other'), { code: 'CORE_INPUT' });
  assert.throws(() => f.client.listTeams({ method: 'POST', authenticated: false }), { code: 'CORE_INPUT' });
  assert.throws(() => f.client.createTeam({}, { signal: 'synthetic-invalid-signal' }), { code: 'CORE_INPUT' });
  await assert.rejects(f.client.createTeam({ name: 'x'.repeat(300) }), { code: 'CORE_REQUEST_LIMIT', outcome: 'not_sent' });
  assert.equal(f.calls.length, 1);
});
