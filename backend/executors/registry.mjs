// Protocol adapters register here; no provider is inferred from a chat model.
export class ExecutorRegistry {
  #entries = new Map();
  register({ id, label, capabilities = {}, open }) {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(id || '') || typeof label !== 'string' || !label || typeof open !== 'function' || this.#entries.has(id)) throw new Error('执行器注册无效或重复');
    const entry = Object.freeze({ id, label, capabilities: Object.freeze({ cancel: false, resume: false, approvals: false, ...capabilities }), open });
    this.#entries.set(id, entry); return this;
  }
  get(id) { const entry = this.#entries.get(id); if (!entry) throw new Error('执行器未注册'); return entry; }
  list() { return [...this.#entries.values()].map(({ id, label, capabilities }) => ({ id, label, capabilities: { ...capabilities } })); }
}
