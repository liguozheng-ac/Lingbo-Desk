import path from 'node:path'
import { quoteIntent, quotePrompt, validateDifference } from './quote-review.mjs'
import { within } from './work-policy.mjs'

// Use the user's own delivery clause. A model's first-stage paraphrase may omit
// the requested files, or even instruct a resumed worker to stop a second time.
export function quoteTargets(text) {
  if (!quoteIntent(text)) return []
  const targets = []
  for (const clause of text.split(/[。；;！!?\n]/u)) {
    const verb = /生成|新建|创建|输出|制作|整理成|导出|另存为|create\b|generate\b/i.exec(clause)
    if (!verb || /先别|不要|暂不|无需|禁止|不用|不再|不必|不需要|不应|先不|do not|don't/i.test(clause)) continue
    const output = clause.slice(verb.index + verb[0].length).split(/(?:，|,)(?:请|再|并|然后|读取|参考|使用|根据|以|保留|不|只)/)[0]
    if (/或|任选|二选一|其中一|任选其一|\bor\b|不要|无需|不用|不生成|不需要|不含|不做|不导出/i.test(output)) continue
    for (const [pattern, ext] of [[/Word\b|\.docx\b/i,'.docx'], [/Excel\b|\.xlsx\b/i,'.xlsx']]) {
      if (!pattern.test(output)) continue
      const names = [...output.matchAll(/[“「『"‘《]([^\\/:*?"<>|“”「」『』‘’《》\r\n]{1,100}\.(?:docx|xlsx))[”」』"’》]/gi)]
        .map(m => m[1]).filter(name => name.toLowerCase().endsWith(ext))
      if (names.length) targets.push(...names)
      else targets.push(ext)
    }
  }
  return [...new Set(targets)]
}

export function workRequirements(job) {
  const original = job.originalInput || job.request
  if (!quoteIntent(original)) return job.request
  const targets = quoteTargets(original)
  const reviewed = !!job.quoteReview?.decision
  const request = targets.length || reviewed ? original : job.request
  const lines = [request, quotePrompt(job)]
  if (targets.length) lines.push('必须交付的文件或格式（逐个新建并用 work_read 回读）' + JSON.stringify(targets))
  if (reviewed) {
    lines.push('当前阶段：已收到用户对汇率问题的答复。已满足的汇率询问和阶段暂停条件已解除，严禁再次索取汇率。按上面的确认口径完成剩余交付，继续遵守其他限制和审批。未提供税率时列为待核实，不推算含税价。')
  }
  return lines.join('\n')
}

// Inspect the exact bytes read back by the worker, not just the file extension
// or a claim in its final response. The broker checks on-disk hashes separately.
export function verifyQuoteDelivery(job, summary) {
  const targets = quoteTargets(job.originalInput || job.request)
  const readbacks = []
  const current = job.receipts.filter(r => r.ok && r.version === job.version)
  for (const target of targets) {
    const match = r => target === '.docx' || target === '.xlsx'
      ? path.extname(r.path).toLowerCase() === target
      : path.basename(r.path).toLowerCase() === target.toLowerCase()
    const write = current.findLast(r => r.path && r.mutation && r.tool === 'work_office' && r.sha256 && match(r))
    if (!write) throw new Error('报价任务仍缺少文件交付，先生成并回读 ' + target)
    const latest = current.findLast(r => r.path === write.path && r.mutation)
    const read = current.slice(current.indexOf(latest) + 1).find(r => r.tool === 'work_read'
      && r.path === write.path && r.sha256 === latest.sha256 && !r.result?.offset && !r.result?.truncated)
    if (!read) throw new Error('须用 work_read 完整回读最新文件 ' + target)
    readbacks.push(read)
    const text = read.result.content ?? JSON.stringify(read.result.sheets)
    validateDifference(text, job.quoteReview)
    if (job.quoteReview?.decision?.rate && within(job.output,write.path) && !text?.includes('差额分解'))
      throw new Error('报价文件缺少系统生成的差额分解，请核对 ' + target)
  }
  validateDifference(summary,job.quoteReview)
  return readbacks
}

