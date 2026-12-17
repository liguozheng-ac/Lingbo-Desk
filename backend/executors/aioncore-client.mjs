import { createSecretRedactor } from '../../engine/src/runtime/diagnostic-privacy.js';

export class CoreRequestError extends Error {
  constructor(code, message, { statusCode, outcome = 'not_sent' } = {}) {
    super(message); this.name = 'CoreRequestError'; this.code = code; this.outcome = outcome;
    if (statusCode !== undefined) this.statusCode = statusCode;
  }
}
const failure = (code, message, options) => new CoreRequestError(code, message, options);
function coreOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw failure('CORE_CONFIG', 'Core 本机地址无效'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw failure('CORE_CONFIG', 'Core 地址必须是指定端口的本机回环地址');
  return url.origin;
}
function id(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value)) throw failure('CORE_INPUT', 'Core 对象编号无效');
  return encodeURIComponent(value);
}
function controls(options) {
  if (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(k => k !== 'signal'))) throw failure('CORE_INPUT', 'Core 请求选项仅支持取消信号');
  if (options?.signal !== undefined && !(options.signal instanceof AbortSignal)) throw failure('CORE_INPUT', 'Core 取消信号无效');
  return options?.signal ? { signal: options.signal } : {};
}
async function boundedJSON(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) { await response.body?.cancel().catch(() => {}); throw failure('CORE_RESPONSE_LIMIT', 'Core 返回的数据过大'); }
  const reader = response.body?.getReader();
  if (!reader) throw failure('CORE_PROTOCOL', 'Core 返回了空响应');
  const parts = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw failure('CORE_RESPONSE_LIMIT', 'Core 返回的数据过大'); }
      parts.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(parts, size).toString('utf8')); }
  catch { throw failure('CORE_PROTOCOL', 'Core 响应格式无效'); }
}

// Server-side transport only. The caller still owns task/session authorization,
// workspace admission, approval correlation and independent artifact verification.
// Never retry a request here: even a rejected request can have partial effects.
export class AionCoreClient {
  #origin; #fetch; #record; #timeoutMs; #responseLimit; #requestLimit;
  #token = ''; #csrf = ''; #redact = createSecretRedactor();
  #generation = 0; #controllers = new Set(); #loggingIn = false;
  constructor({ origin, fetchImpl = globalThis.fetch, record = () => {}, timeoutMs = 30000, responseLimit = 4 * 1024 * 1024, requestLimit = 256 * 1024 } = {}) {
    this.#origin = coreOrigin(origin);
    if (typeof fetchImpl !== 'function' || typeof record !== 'function' || ![timeoutMs, responseLimit, requestLimit].every(n => Number.isSafeInteger(n) && n > 0) || timeoutMs > 120000 || responseLimit > 32 * 1024 * 1024 || requestLimit > 4 * 1024 * 1024) throw failure('CORE_CONFIG', 'Core 连接参数无效');
    this.#fetch = fetchImpl; this.#record = record; this.#timeoutMs = timeoutMs; this.#responseLimit = responseLimit; this.#requestLimit = requestLimit;
  }
  get status() { return { origin: this.#origin, connected: !!this.#token && !!this.#csrf, activeRequests: this.#controllers.size }; }
  disconnect() {
    this.#generation++; this.#token = ''; this.#csrf = ''; this.#redact = createSecretRedactor();
    for (const controller of this.#controllers) controller.abort();
  }
  async login({ username = 'admin', password, signal } = {}) {
    if (this.#loggingIn) throw failure('CORE_AUTH_BUSY', 'Core 正在登录，请稍后重试');
    if (typeof username !== 'string' || !username || username.length > 200 || typeof password !== 'string' || !password || password.length > 4096) throw failure('CORE_INPUT', 'Core 登录信息无效');
    controls({ signal });
    this.disconnect(); this.#loggingIn = true;
    const generation = this.#generation;
    try {
      const { value, csrf } = await this.#exchange('login', '/login', { method: 'POST', body: { username, password }, signal, authenticated: false });
      if (generation !== this.#generation) throw failure('CORE_DISCONNECTED', 'Core 连接已关闭');
      if (value?.success !== true || typeof value.token !== 'string' || value.token.length < 8 || value.token.length > 16384 || /\s/.test(value.token) || !csrf) throw failure('CORE_AUTH_PROTOCOL', 'Core 登录响应缺少有效的会话或 CSRF 校验信息', { outcome: 'response_received' });
      this.#token = value.token; this.#csrf = csrf; this.#redact = createSecretRedactor([password, this.#token, this.#csrf]);
      return { connected: true };
    } finally { this.#loggingIn = false; }
  }
  async #exchange(operation, route, { method = 'GET', body, signal, authenticated = true } = {}) {
    if (authenticated && !this.status.connected) throw failure('CORE_AUTH_REQUIRED', '请先连接 Core');
    let serialized;
    try { if (body !== undefined) serialized = JSON.stringify(body); }
    catch { throw failure('CORE_INPUT', 'Core 请求内容无效'); }
    if (serialized !== undefined && Buffer.byteLength(serialized) > this.#requestLimit) throw failure('CORE_REQUEST_LIMIT', 'Core 请求内容过大');
    if (signal?.aborted) throw failure('CORE_ABORTED', 'Core 请求已取消');
    const controller = new AbortController(), generation = this.#generation;
    // Health checks start an ACP process and may resolve a newly updated Store app.
    // Keep the existing deadline for every task, including writes and approvals.
    const timeout = operation === 'agents.health' ? Math.max(30000, this.#timeoutMs) : this.#timeoutMs;
    const budget = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]);
    this.#controllers.add(controller);
    const started = Date.now(); let sent = false, statusCode, code;
    try {
      const headers = { Accept: 'application/json', ...(serialized === undefined ? {} : { 'Content-Type': 'application/json' }) };
      if (authenticated) Object.assign(headers, { Authorization: 'Bearer ' + this.#token, Cookie: 'aionui-csrf-token=' + this.#csrf, 'x-csrf-token': this.#csrf });
      sent = true;
      const response = await this.#fetch(this.#origin + route, { method, headers, ...(serialized === undefined ? {} : { body: serialized }), redirect: 'manual', signal: budget });
      statusCode = response.status;
      if (response.status >= 300 && response.status < 400) { await response.body?.cancel().catch(() => {}); throw failure('CORE_REDIRECT', 'Core 返回了重定向，连接已拒绝'); }
      // Error bodies may echo provider credentials, user text or paths. Do not
      // retain them in errors, logs or causes, even after JSON parsing.
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 401 && authenticated && generation === this.#generation) this.disconnect();
        throw failure(response.status === 401 ? 'CORE_AUTH_EXPIRED' : 'CORE_HTTP', response.status === 401 ? 'Core 会话已失效，请重新连接；本次请求未自动重发' : 'Core 拒绝了请求，请核对任务实际状态', { statusCode: response.status });
      }
      const value = await boundedJSON(response, this.#responseLimit);
      if (generation !== this.#generation) throw failure('CORE_DISCONNECTED', 'Core 连接已关闭');
      if (!value || typeof value !== 'object' || value.success === false) throw failure('CORE_PROTOCOL', 'Core 未返回有效结果');
      let csrf = '';
      for (const cookie of response.headers.getSetCookie()) {
        const match = /^aionui-csrf-token=([A-Za-z0-9_-]{16,256})(?:;|$)/.exec(cookie);
        if (match) csrf = match[1];
      }
      return { value, csrf };
    } catch (error) {
      const outcome = !sent ? 'not_sent' : statusCode >= 400 && statusCode < 500 ? 'rejected' : method === 'GET' ? 'read_failed' : 'unknown';
      code = error instanceof CoreRequestError ? error.code : budget.aborted ? 'CORE_ABORTED' : 'CORE_TRANSPORT';
      throw failure(code, error instanceof CoreRequestError ? error.message : budget.aborted ? 'Core 请求已取消或超时；请核对实际状态' : 'Core 连接中断；本次请求未自动重发', { statusCode, outcome });
    } finally {
      this.#controllers.delete(controller);
      try { this.#record({ type: 'core.request', at: Date.now(), data: { operation, method, statusCode: statusCode ?? 0, ok: !code, durationMs: Date.now() - started, ...(code ? { code } : {}) } }); } catch { /* Diagnostics must not change an execution result. */ }
    }
  }
  async #request(operation, route, options) {
    const { value, csrf } = await this.#exchange(operation, route, options);
    if (csrf && csrf !== this.#csrf) { this.#csrf = csrf; this.#redact = createSecretRedactor([this.#token, csrf]); }
    return this.#redact(value.data ?? value);
  }
  listTeams(options) { return this.#request('teams.list', '/api/teams', controls(options)); }
  listAssistants(options) { return this.#request('assistants.list', '/api/assistants', controls(options)); }
  checkAgent(agentId, options) { return this.#request('agents.health', '/api/agents/' + id(agentId) + '/health-check', { ...controls(options), method: 'POST', body: {} }); }
  createAgent(value, options) { return this.#request('agents.create', '/api/agents/custom', { ...controls(options), method: 'POST', body: value }); }
  createAssistant(value, options) { return this.#request('assistants.create', '/api/assistants', { ...controls(options), method: 'POST', body: value }); }
  createTeam(value, options) { return this.#request('teams.create', '/api/teams', { ...controls(options), method: 'POST', body: value }); }
  getTeam(teamId, options) { return this.#request('teams.get', '/api/teams/' + id(teamId), controls(options)); }
  teamState(teamId, options) { return this.#request('teams.state', '/api/teams/' + id(teamId) + '/run-state', controls(options)); }
  teamTasks(teamId, options) { return this.#request('teams.tasks', '/api/teams/' + id(teamId) + '/tasks', controls(options)); }
  teamMailbox(teamId, options) { return this.#request('teams.mailbox', '/api/teams/' + id(teamId) + '/mailbox', controls(options)); }
  sendTeamMessage(teamId, value, options) { return this.#request('teams.send', '/api/teams/' + id(teamId) + '/messages', { ...controls(options), method: 'POST', body: value }); }
  ensureTeam(teamId, options) { return this.#request('teams.start', '/api/teams/' + id(teamId) + '/session', { ...controls(options), method: 'POST', body: {} }); }
  setTeamReadOnly(teamId, options) { return this.#request('teams.mode', '/api/teams/' + id(teamId) + '/session-mode', { ...controls(options), method: 'POST', body: { mode: 'read-only' } }); }
  stopTeam(teamId, options) { return this.#request('teams.stop', '/api/teams/' + id(teamId) + '/session', { ...controls(options), method: 'DELETE' }); }
  attachMember(teamId, slotId, options) { return this.#request('teams.attach', '/api/teams/' + id(teamId) + '/agents/' + id(slotId) + '/attach', { ...controls(options), method: 'POST', body: {} }); }
  cancelRun(teamId, runId, options) { return this.#request('teams.cancel', '/api/teams/' + id(teamId) + '/runs/' + id(runId) + '/cancel', { ...controls(options), method: 'POST', body: {} }); }
  confirmations(conversationId, options) { return this.#request('approvals.list', '/api/conversations/' + id(conversationId) + '/confirmations', controls(options)); }
  conversationMessages(conversationId, options) { return this.#request('messages.list', '/api/conversations/' + id(conversationId) + '/messages', controls(options)); }
  confirm(conversationId, callId, { msgId, optionId }, options) {
    if (typeof optionId !== 'string' || !['allow-once', 'allow_once', 'reject-once', 'reject_once', 'cancel'].includes(optionId)) throw failure('CORE_INPUT', '仅支持一次性许可选择');
    id(msgId);
    return this.#request('approvals.decide', '/api/conversations/' + id(conversationId) + '/confirmations/' + id(callId) + '/confirm', { ...controls(options), method: 'POST', body: { msg_id: msgId, data: optionId, always_allow: false } });
  }
}
