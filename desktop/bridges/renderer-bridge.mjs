import { useChatStore } from '@lingbo/stage-ui/stores/chat'
import { useChatSessionStore } from '@lingbo/stage-ui/stores/chat/session-store'
import { useProviderConfigStore } from '@lingbo/stage-ui/stores/providers/config'
import { useLlmToolsStore } from '@lingbo/stage-ui/stores/ai/chat-llm/tools'
import { useMemoryStore } from '@lingbo/stage-ui/stores/memory'
import { useConsciousnessStore } from '@lingbo/stage-ui/stores/modules/consciousness'
import { useHearingStore } from '@lingbo/stage-ui/stores/modules/hearing'
import { useSpeechStore } from '@lingbo/stage-ui/stores/modules/speech'
import { getActivePinia } from 'pinia'
import { toast } from 'vue-sonner'
import { watch } from 'vue'

import { parseCommand, personalInput } from './lingbo-commands'
import { attachVoiceDiagnostics } from './lingbo-voice'
import { bridgeSchemas } from './lingbo-work-schema'
import { createApprovalTurns, createTaskNoticeQueue, taskNoticeBusy } from './lingbo-task-notices'
import { teamSchemas } from './lingbo-team-schema'
import { teamTaskNotice } from './lingbo-team-notices'
import { bridgeToolRoute, noticeTurn, toolTurnAllowed, settleToolTurn } from './lingbo-team-tools'

// Only the main Stage owns this connection. Settings and chat windows share it.
const leader = new URL(location.href).searchParams.get('synced-leader') === 'true'
if (leader)
  start().catch(error => console.error('[Lingbo bridge]', error.message))

async function start() {
  let pinia
  for (let attempt = 0; attempt < 300; attempt++) {
    pinia = getActivePinia()
    if (pinia?._a)
      break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  if (!pinia?._a)
    throw new Error('LINGBO stores did not become ready')
  const chat = useChatStore(pinia)
  const sessions = useChatSessionStore(pinia)
  const providers = useProviderConfigStore(pinia)
  const runtimeOrigin = window.__lingboRuntime?.gatewayOrigin
  const origin = runtimeOrigin || 'http://127.0.0.1:3850'
  const originURL = new URL(origin)
  if (originURL.protocol !== 'http:' || originURL.hostname !== '127.0.0.1' || originURL.origin !== origin)
    throw new Error('Invalid local gateway origin')
  if (runtimeOrigin) {
    const bootstrap = await fetch('/local-gateway-bootstrap').then(response => { if (!response.ok) throw new Error('Local gateway bootstrap failed'); return response.json() })
    if (bootstrap.baseURL !== origin + '/v1/' || !/^[a-f0-9]{64}$/.test(bootstrap.token))
      throw new Error('Invalid local gateway bootstrap')
    for (const [id, extra] of [['openai-compatible', {}], ['openai-compatible-audio-transcription', { model: 'local-paraformer' }], ['openai-compatible-audio-speech', { model: 'local-doubao-tts', voice: 'local-vivi' }]]) {
      if (providers.getProviderConfig(id)?.baseUrl)
        continue
      providers.ensureProvider(id, id)
      await providers.updateProviderConfig(id, { baseUrl: bootstrap.baseURL, apiKey: bootstrap.token, ...extra }, 'configured')
    }
    const consciousness = useConsciousnessStore(pinia), hearing = useHearingStore(pinia), speech = useSpeechStore(pinia)
    if (!consciousness.activeProvider) { consciousness.activeProvider = 'openai-compatible'; consciousness.activeModel = 'voice-agent-default' }
    if (!hearing.activeTranscriptionProvider) { hearing.activeTranscriptionProvider = 'openai-compatible-audio-transcription'; hearing.activeTranscriptionModel = 'local-paraformer' }
    if (!speech.activeSpeechProvider || speech.activeSpeechProvider === 'speech-noop') { speech.activeSpeechProvider = 'openai-compatible-audio-speech'; speech.activeSpeechModel = 'local-doubao-tts'; speech.activeSpeechVoiceId = 'local-vivi' }
  }
  const config = providers.getProviderConfig('openai-compatible')
  if (!config?.baseUrl || new URL(config.baseUrl).origin !== origin)
    return
  const headers = { 'Authorization': `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' }
  const lifetime = new AbortController()
  const originalFetch = window.fetch.bind(window)
  const status = { ready: true, snapshots: 0, notices: 0, stops: 0, modelRequests: 0, lastTaskId: null, lastError: null }
  window.__lingboBridge = status
  if(runtimeOrigin)void import('./lingbo-companion.mjs').then(({mountCompanion})=>
    mountCompanion({pinia,chat,sessions,origin,headers,fetch:originalFetch,signal:lifetime.signal})).catch(()=>{status.lastError='角色中心初始化失败'})
  const noticeKey = 'lingbo/validated-task-notices'
  const notified = new Set(JSON.parse(localStorage.getItem(noticeKey) || '[]'))
  const inputs = new Map()
  // Preserve native entries on disk while using the backend's explicit memory
  // for every new turn and work task. No hidden duplicate memory writes.
  useMemoryStore(pinia).enabled = false
  const toolStore = useLlmToolsStore(pinia)
  const allSchemas = [...bridgeSchemas, ...teamSchemas]
  toolStore.addTools(...allSchemas.map(schema => ({
    ...schema, id: schema.function.name, defaultActive: true,
    async execute(raw) {
      try {
        const args = typeof raw === 'string' ? JSON.parse(raw) : { ...raw }
        const sessionId = chat.activeSendSessionId || sessions.activeSessionId
        const turn = inputs.get(sessionId)
        if (!toolTurnAllowed(turn, schema.function.name.startsWith('lingbo_team') || schema.function.name === 'lingbo_submit_team_task'))
          throw new Error('后台通知或缺少原始对话轮次时不能执行工作工具')
        const turnId = inputs.get(sessionId)?.turnId || crypto.randomUUID()
        const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(args))))).map(b => b.toString(16).padStart(2, '0')).join('')
        if (schema.function.name === 'lingbo_work_control' && args.action === 'answer_quote')
          throw new Error('本项补充需要用户直接回答或在工作台填写')
        const original = turn.original
        if (schema.function.name === 'lingbo_submit_work' && original)
          args.originalInput = original
        const routeHeaders = schema.function.name === 'lingbo_submit_team_task' && original ? { 'X-Lingbo-Turn-Input': encodeURIComponent(original) } : {}
        const response = await originalFetch(`${origin}${bridgeToolRoute(schema.function.name)}`, { method: 'POST', headers: { ...headers, ...routeHeaders, 'X-Lingbo-Session': sessionId, 'X-Request-ID': `${turnId}:${fingerprint}` }, body: JSON.stringify(args), signal: AbortSignal.timeout(10000) })
        const result = await response.json()
        return JSON.stringify(response.ok ? result : { ok: false, error: result.error?.message || '工作任务请求失败' })
      }
      catch (error) { return JSON.stringify({ ok: false, error: error.message }) }
    },
  })))
  status.workToolNames = bridgeSchemas.map(s => s.function.name)
  status.teamToolNames = teamSchemas.map(s => s.function.name)
  const notices = createTaskNoticeQueue({
    isBusy(sessionId) {
      const host = pinia._s.get('voice')
      return taskNoticeBusy({ sessionId, activeSessionId: sessions.activeSessionId,
        sending: chat.sending, inputActive: !!host?.controller.activeInput,
        inputPhase: host?.state?.phase, activeTurns: host?.activeTurns })
    },
    deliver: (sessionId, notice, key) => chat.notifyConversation(sessionId, approvals.bind(key, sessionId, notice)),
    onError: error => { status.lastError = error.message },
  })
  const approvals = createApprovalTurns({
    queue: notices,
    interrupt(turn) {
      // A notification can still be playing after its chat send has settled.
      const host = pinia._s.get('voice')
      const stopped = host?.interrupt([turn], 'manual-chat').done
      void Promise.all([stopped, chat.cancelTurn(turn)]).catch(error => { status.lastError = error.message })
    },
    async current(sessionId, ref, signal) {
      const response = await originalFetch(origin + '/notice/current', {
        headers: { ...headers, 'X-Lingbo-Session': sessionId, 'X-Lingbo-Notice': ref },
        signal: AbortSignal.any([lifetime.signal, signal, AbortSignal.timeout(2000)]),
        cache: 'no-store',
      })
      return response.ok && (await response.json()).current === true && sessions.activeSessionId === sessionId
    },
  })
  const voice = attachVoiceDiagnostics(pinia, report, approvals.canPlay)
  let heartbeat
  const removeBeforeSend = chat.onBeforeSend(async (message, context) => {
    const noticeOnly = !!approvals.header(context) || noticeTurn(sessions, context)
    const command = noticeOnly ? null : parseCommand(message)
    const original = !noticeOnly && typeof message === 'string' && message.length <= 800 ? message.trim() : ''
    inputs.set(context.sessionId, { original, command, turnId: context.turnId, personal: noticeOnly ? null : personalInput(message), noticeOnly })
    voice.stampTurn(context, command?.action === 'stop_speech')
  })
  const removeAfterSend = chat.onAfterSend(async (_message, context) => {
    settleToolTurn(inputs, context)
  })

  // Add request ownership at the LLM action boundary. LINGBO can compose the user
  // text before inference, so command recognition uses its original send hook.
  const removeModelAction = pinia._s.get('llm').$onAction(({ name, args }) => {
    const options = args[3]
    const current = providers.getProviderConfig('openai-compatible')
    if (name === 'stream' && options?.providerId === 'openai-compatible' && current?.baseUrl && new URL(current.baseUrl).origin === origin) {
      const requestHeaders = new Headers(options.headers)
      for (const key of ['X-Lingbo-Command', 'X-Lingbo-Personal-Input', 'X-Lingbo-Turn-Input', 'X-Lingbo-Notice', 'X-Voice-Trace']) requestHeaders.delete(key)
      const sessionId = chat.activeSendSessionId || sessions.activeSessionId
      requestHeaders.set('X-Lingbo-Session', sessionId)
      const command = inputs.get(sessionId)?.command
      const turnId = inputs.get(sessionId)?.turnId
      const personal = inputs.get(sessionId)?.personal
      if (inputs.get(sessionId)?.noticeOnly) requestHeaders.set('X-Lingbo-Notice', approvals.header({ sessionId, turnId }) || '1')
      const original = inputs.get(sessionId)?.original
      if (original && !personal)
        requestHeaders.set('X-Lingbo-Turn-Input', encodeURIComponent(original))
      if (personal)
        requestHeaders.set('X-Lingbo-Personal-Input', encodeURIComponent(personal))
      if (turnId)
        requestHeaders.set('X-Voice-Trace', turnId)
      if (command)
        requestHeaders.set('X-Lingbo-Command', command.action)
      status.modelRequests++
      const ownershipHeaders = Object.fromEntries(requestHeaders.entries())
      options.headers = ownershipHeaders
      const resolveStep = options.resolveStep
      if (resolveStep) {
        options.resolveStep = async () => {
          const next = await resolveStep()
          const request = next.chatProvider.generation(next.model)
          if (next.providerId !== 'openai-compatible' || new URL(request.config.baseURL).origin !== origin)
            return next
          return { ...next, headers: { ...next.headers, ...ownershipHeaders } }
        }
      }
    }
  }, true)
  addEventListener('pagehide', () => {
    lifetime.abort()
    clearInterval(heartbeat)
    voice.close()
    notices.close()
    removeBeforeSend()
    removeAfterSend()
    removeModelAction()
    eventConnection?.abort()
    removeSessionWatch()
    toolStore.removeToolsByIds(...allSchemas.map(s => s.function.name))
  }, { once: true })
  async function report(type, data) {
    try {
      await originalFetch(`${origin}/bridge-event`, { method: 'POST', headers: { ...headers, 'X-Lingbo-Session': sessions.activeSessionId }, body: JSON.stringify({ type, data }), signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(8000)]) })
    }
    catch { /* The status endpoint remains available after reconnect. */ }
  }
  async function snapshot(task) {
    status.snapshots++
    status.lastTaskId = task.id
    if (!['completed', 'cancelled', 'failed'].includes(task.status) || !sessions.sessionMetas[task.sessionId])
      return
    const key = `${task.id}:${task.status}`
    if (notified.has(key))
      return
    notified.add(key)
    localStorage.setItem(noticeKey, JSON.stringify([...notified].slice(-100)))
    const text = task.status === 'completed'
      ? `报告已经生成，可以在本机任务台${task.sourceId ? '下载 Word 报告' : '查看报告'}。`
      : task.status === 'cancelled' ? '报告任务已经取消。' : '报告任务失败，请在本机任务测试台查看错误。'
    toast(text)
    notices.enqueue(`report:${task.id}`, task.sessionId, { source: 'lingbo-report-task', text: `${text} 请简短告知用户，不念编号，不执行新任务。` })
    status.notices++
    await report('notice.accepted', { taskId: task.id, sessionId: task.sessionId, status: task.status })
  }
  async function handle(event) {
    if (event.type === 'team.snapshot') {
      if (!sessions.sessionMetas[event.data.sessionId]) return
      const approval = approvals.update(`team:${event.data.id}`, event.data)
      const item = teamTaskNotice(event.data)
      if (!item || notified.has(item.key)) return
      notified.add(item.key)
      localStorage.setItem(noticeKey, JSON.stringify([...notified].slice(-100)))
      if (sessions.activeSessionId === item.sessionId) toast(item.text)
      notices.enqueue(`team:${item.taskId}`, item.sessionId, { ...item.notice, approval })
      status.notices++
      return
    }
    if (event.type === 'work.snapshot') {
      const task = event.data
      if (!sessions.sessionMetas[task.sessionId]) return
      const approval = approvals.update(`work:${task.id}`, task)
      // A reply from the workbench can arrive before the voice queue is free.
      if (!task.clarification) notices.discard('question:' + task.id)
      const key = `${task.id}:${task.approval?.id || (task.clarification ? 'question-' + task.version : task.status)}`
      if ((['completed', 'failed', 'interrupted'].includes(task.status) || task.approval || task.clarification) && !notified.has(key)) {
        notified.add(key)
        localStorage.setItem(noticeKey, JSON.stringify([...notified].slice(-100)))
        const text = task.clarification?.question || (task.approval ? '工作任务需要确认，请打开本机任务台查看具体动作。' : task.status === 'completed' ? '工作任务已结束，可以在任务台查看产物和执行回执。' : '工作任务未完成，请在任务台查看原因。')
        toast(text)
        notices.enqueue(task.clarification ? 'question:' + task.id : `work:${task.id}`, task.sessionId, { source: 'lingbo-work-task', approval, text: task.clarification ? `${text} 请直接向用户询问，并保留两种回答方式。` : `${text} 这是状态通知，不念编号，不执行新任务。只用一两句简短汇报，具体过程留在任务台。` })
      }
      return
    }
    if (event.type === 'task.snapshot')
      return snapshot(event.data)
    if (event.type === 'speech.stop_requested' && sessions.sessionMetas[event.data.sessionId]) {
      const receipt = await voice.stop(event.data)
      status.stops++
      await report('speech.stopped', { sessionId: event.data.sessionId, ...receipt })
    }
  }
  async function synchronize(sessionId) {
    const ownedHeaders = { ...headers, 'X-Lingbo-Session': sessionId }
    const response = await originalFetch(`${origin}/status`, { headers: ownedHeaders, signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(8000)]) })
    if (!response.ok)
      throw new Error('Task status unavailable')
    const value = await response.json()
    for (const task of value.jobs) await snapshot(task)
    const teams = await originalFetch(`${origin}/teams/chat-context`, { headers: ownedHeaders, signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(8000)]) })
    if (teams.ok) for (const task of (await teams.json()).jobs) await handle({ type: 'team.snapshot', data: task })
  }
  let eventConnection
  const removeSessionWatch = watch(() => sessions.activeSessionId, () => eventConnection?.abort('session-changed'))
  await report('connected', { sessionId: sessions.activeSessionId })
  heartbeat = setInterval(report, 5000, 'heartbeat', {})
  while (!lifetime.signal.aborted) {
    const sessionId = sessions.activeSessionId
    const connection = new AbortController()
    eventConnection = connection
    try {
      const response = await originalFetch(`${origin}/events`, { headers: { ...headers, 'X-Lingbo-Session': sessionId }, signal: AbortSignal.any([lifetime.signal, connection.signal]) })
      if (!response.ok)
        throw new Error('Task event connection rejected')
      await synchronize(sessionId)
      if (status.lastError)
        toast('Lingbo 任务连接已恢复。')
      status.lastError = null
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let pending = ''
      while (!lifetime.signal.aborted) {
        const { value, done } = await reader.read()
        if (done)
          break
        pending += value
        const frames = pending.split('\n\n')
        pending = frames.pop()
        for (const frame of frames) {
          const line = frame.split('\n').find(value => value.startsWith('data: '))
          if (line)
            handle(JSON.parse(line.slice(6))).catch((error) => { status.lastError = error.message })
        }
      }
    }
    catch (error) {
      if (!lifetime.signal.aborted && connection.signal.reason !== 'session-changed') {
        if (!status.lastError)
          toast('Lingbo 任务连接已断开，正在自动重连；请勿重复提交任务。')
        status.lastError = error.message
      }
    }
    if (!lifetime.signal.aborted && connection.signal.reason !== 'session-changed')
      await new Promise(resolve => setTimeout(resolve, 2000))
  }
}
