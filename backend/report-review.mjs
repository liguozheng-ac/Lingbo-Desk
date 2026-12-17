// Conservative consistency checks, not certification of the source or exchange rate.
const unitPrice = /^(?:(CNY|JPY|USD|EUR)\s*(\d{1,12}(?:\.\d{1,8})?)|(\d{1,12}(?:\.\d{1,8})?)\s*(CNY|JPY|USD|EUR))(?:\s*(?:\/|每)\s*([\p{L}]{1,8}))?$/iu
function price(cell) {
  const m = unitPrice.exec(cell)
  return m && { currency:(m[1] || m[4]).toUpperCase(), value:Number(m[2] || m[3]), unit:m[5] }
}

function prices(text) {
  let columns, pair
  for (const line of text.split(/\r?\n/)) {
    const cells = line.trim().replace(/^\||\|$/g,'').split('|').map(s=>s.trim())
    if (cells.length !== 3) { columns = null; continue }
    const labels = cells.slice(1).map(c=>/^(?:供应商\s*)?([AB])(?:\s|\(|$)/i.exec(c)?.[1].toUpperCase())
    if (labels.includes('A') && labels.includes('B')) { columns = labels; continue }
    if (!columns || !/^(?:有效)?单价$/.test(cells[0])) continue
    if (pair) return null // multiple line items or revisions are ambiguous
    const a = price(cells[1 + columns.indexOf('A')]), b = price(cells[1 + columns.indexOf('B')])
    if (!a || !b || a.unit !== b.unit) return null
    pair = { A:a, B:b }
  }
  return pair
}

function priceIssue(raw) {
  const text = raw.replace(/[*\x60]/g,'').replace(/(\d),(?=\d{3}(?!\d))/g,'$1')
  const pair = prices(text)
  if (!pair) return ''
  const { A, B } = pair
  if (A.currency !== B.currency) {
    const rates = new Set()
    for (const m of text.matchAll(/(?<![\d.])1\s*(CNY|JPY|EUR|USD)\s*=\s*(\d{1,8}(?:\.\d{1,10})?)\s*(CNY|JPY|EUR|USD)\b/gi)) {
      const from=m[1].toUpperCase(), to=m[3].toUpperCase(), rate=Number(m[2])
      if (rate>0 && from===A.currency && to===B.currency) rates.add(rate)
      if (rate>0 && from===B.currency && to===A.currency) rates.add(1/rate)
    }
    if (rates.size !== 1) return ''
    A.value *= [...rates][0]
  }
  const claims = /(?:供应商\s*)?([AB])\s*(?:虽然?|的)?\s*(?:有效)?单价(?:与原币应付)?\s*(高于|低于|大于|小于|等于)\s*(?:供应商\s*)?([AB])(?![A-Za-z])/gi
  for (const m of text.matchAll(claims)) {
    const left=pair[m[1].toUpperCase()].value, right=pair[m[3].toUpperCase()].value
    const difference=left-right
    if (Math.abs(difference) <= Math.max(1,left,right)*1e-10) continue
    if (Math.sign(difference) !== ({高于:1,大于:1,低于:-1,小于:-1,等于:0})[m[2]])
      return '单价高低结论与文内表格或换算结果矛盾。请分别核算单价、含运费应付和评审成本，无法确定时删去比较并标明待确认。'
  }
  return ''
}

// Check only explicitly titled Japanese sections. Keep filenames and Chinese
// text in the rest of a bilingual report outside the language check.
function japaneseIssue(text) {
  let inside = false
  for (const row of text.split(/\r?\n/)) {
    const line=row.trim().replace(/\*\*/g,'')
    if (/^(?:#{1,6}\s*)?(?:日本語(?:の)?(?:要約|まとめ|サマリー)|日[文语]摘要|Japanese summary)(?:\s*\([^)]*\))?[: ]*$/i.test(line)) {
      inside=true
      continue
    }
    if (/^(?:#{1,6}\s|[一二三四五六七八九十]+、|来源$|資料來源$|资料来源$|参考资料$)/.test(line)) inside=false
    if (!inside) continue
    const body=line.replace(/[\p{L}\p{N}_.-]{1,255}\.(?:txt|md|pdf|xlsx?|docx?|csv)/giu,'')
    if (/税费|运费|报价|供应商|评审成本|評審コスト|待确认/.test(body))
      return '日语摘要混入中文术语。请按原意使用税金、送料、見積もり、仕入先、評価コスト等自然日语，保留真实来源文件名。'
  }
  return ''
}

export function reportIssue(raw, references = () => new Set()) {
  const text = String(raw).normalize('NFKC')
  let valid
  for (const m of text.matchAll(/\bS\d+-P\d+\b/gi)) {
    valid ??= references()
    if (!valid.has(m[0])) return '来源编号 '+m[0].slice(0,40)+' 不在本任务的上传快照中。请按已读取的文件名引用，或核对上传资料的真实段落编号。'
  }
  return japaneseIssue(text) || (text.includes('单价') ? priceIssue(text) : '')
}
