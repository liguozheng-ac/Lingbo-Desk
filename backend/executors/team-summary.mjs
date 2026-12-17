// Apply only to an explicit, exact sentence count in a single text report.
// Neither a generic Japanese request nor an example sets a delivery constraint.
const digits = '〇一二三四五六七八九'
export function summaryCount(request='') {
  const counts = new Set()
  for (const clause of request.normalize('NFKC').split(/[。；;\n!?！？]/)) {
    if (/不要|不用|不需要|无需|不要求|不超过|至少|最多|以内|左右|例如|比如|示例|可选|at (?:least|most)|up to|no more than|optional|以下|以上/i.test(clause)) continue
    const match=/(?:^|[^\d一二三四五六七八九十百到至~\-])([1-9一二两三四五六七八九])\s*句(?:话)?(?:的)?\s*日[文语](?:的)?(?:摘要|总结|小结)|(?:日[文语](?:摘要|总结|小结)|日本語の?要約)[\s,:、(]*(?:写成|写|仅用|用|为|共|を|は)?\s*([1-9一二两三四五六七八九])\s*[句文]|([1-9一二三四五六七八九])文の日本語要約|\b(two|[1-9])[- ]sentence Japanese summary\b/i.exec(clause)
    if(!match && /日本語の?要約|日[文语]摘要/.test(clause)) {
      const exact=/(?:用|恰好|正好|共)([1-9一二两三四五六七八九])句日[文语](?:概括|总结|[,\s]|$)/.exec(clause)
      if(exact) counts.add(exact[1]==='两'?2:Number(exact[1])||digits.indexOf(exact[1]))
    }
    if(!match) continue
    const value=match.slice(1).find(Boolean).toLowerCase()
    counts.add(value==='两'||value==='two'?2:Number(value)||digits.indexOf(value))
  }
  return counts.size===1?[...counts][0]:0
}

export function summarySpec(job) {
  const files=(job.outputs||[]).filter(n=>/\.(?:md|txt)$/i.test(n))
  if (files.length!==1) return
  const count=job.summarySentences ?? summaryCount(job.request)
  if (Number.isInteger(count)&&count>0&&count<=9) return {name:files[0],count}
}

export function summaryPrompt(job) {
  const spec=summarySpec(job)
  if(!spec) return ''
  return 'Mandatory acceptance criterion: forward this requirement to Reviewer. End the report with a separate heading "## 日本語要約" and EXACTLY '+spec.count+' natural Japanese sentences, each ending in 。. Count them before requesting approval. Use Japanese business terms such as 見積書, 送料 and 納期. No Chinese labels or lists in the summary. Keep source filenames and calculations in the preceding report. Never invent tax, currency or rankings.\n'
}

export function summaryIssue(job, name, content) {
  const spec=summarySpec(job)
  if(!spec||spec.name!==name) return ''
  return validateSummary(content,spec.count,job.inputs)
}

export function validateSummary(content,count,inputs=[],optional=false) {
  const rows=content.normalize('NFKC').split(/\r?\n/)
  const heading=/^\s*(?:#{1,6}\s*)?(?:\*\*)?(?:日本語(?:の)?(?:要約|まとめ|サマリー)|日[文语]摘要|Japanese summary)(?:\s*\([^)]*\))?[: ]*(?:\*\*)?\s*$/i
  const indices=rows.flatMap((row,i)=>heading.test(row)?[i]:[])
  if(optional && !indices.length)return ''
  if(indices.length!==1)return '请用单独一行「## 日本語要約」标明日语摘要。'
  const body=rows.slice(indices[0]+1)
  const next=body.findIndex(row=>/^\s*#{1,6}\s+/.test(row))
  let text=body.slice(0,next<0?undefined:next).join(' ').trim()
  for(const file of inputs) text=text.replaceAll(file.name.normalize('NFKC'),'出典')
  const sentences=text.split(/[。!?]+/).map(s=>s.trim())
  if(sentences.pop()!==''||sentences.length!==count||sentences.some(s=>!s))
    return '本轮要求恰好 '+count+' 句日语摘要，请逐句用日语句号结尾，并核对句数。'
  if(sentences.some(s=>!/[ぁ-ゖ]/.test(s)||/文件|报价|运费|交期|单价|待确认|税费|供应商|两份|日元|人民币|报告|发票/.test(s)))
    return '日语摘要缺少日语句式或含中文标签。请使用自然日语，来源文件名可保留在正文。'
  return ''
}
