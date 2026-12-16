import fs from 'node:fs';
import path from 'node:path';
import { realTarget, sha } from '../work-policy.mjs';
import { quoteFields } from '../quote-review.mjs';
import { namesOutput } from '../task-routing.mjs';

// Foreground read-only answers. Never interpolate teammate prose, source text,
// file paths or an unverified model summary into speech or a new model prompt.
const live = new Set(['queued','starting','running','awaiting_approval','cancel_requested','interrupted']);
const lang = text => /[\u3040-\u30ff]|進捗|見積|納期/.test(text) ? 1 : /\p{Script=Han}/u.test(text) ? 0 : 2;
const askWhich = ['请说出要查的团队产物文件名。','どのチームタスクですか。出力ファイル名を教えてください。','Which team task do you mean? Please include its output filename.'];
const progress = /进展|进度|做到哪|做得怎么样|做完了吗|还要多久|做到第几|还差什么|还剩什么|完成了?吗|弄好了吗|進捗|どこまで|終わりましたか|あと何|how(?:'s| is| are) .{0,55}(?:going|coming|doing|progressing)|how (?:far|much).{0,45}(?:along|done|left|finished|completed)|what(?:'s| is| have you| has been).{0,40}(?:left|done|finished|completed|progress|status)|\b(?:task|report|team|comparison) (?:status|progress)\b|what remains|how much longer|^(?:any )?(?:updates?|progress|status)\b|(?:is|are) .{0,40}(?:done|ready|finished|complete)\b/iu;
const quote = /运费|送料|税|单价|単価|数量|交期|交付日期|納期|納品予定日|便宜|安い|合计|合計|総額|\b(?:freight|shipping|tax(?:es)?|vat|unit price|quantit(?:y|ies)|delivery|lead time|cheaper|total)\b/iu;
const question = /[?？]|多少|几天|是否|哪|什么|了吗|吗[。!]*$|呢[。!]*$|何日|教えて|いつ|いくら|ですか|ますか|どう|^(?:what|which|how|when|is|are|does|do|can you tell me)\b/iu;
const action = /取消|暂停|继续执行|删除|修改|写入|保存|导出|派发|派单|翻译|记住|生成|新建|不要|别查|停止|キャンセル|中止|作成|保存|翻訳|変更|削除|\b(?:cancel|stop|pause|resume|change|update the|generate|create|send|save|delete|translate|write|remember|don't|do not)\b/iu;

export function spokenProgress(job, l = 0) {
  const n = job.inputs?.length || 0, read = new Set(job.readInputs || []).size;
  const evidence = job.fileEvidence || [];
  const draft = evidence.some(e => e.operation === 'write');
  const verified = job.verification?.verified === true || job.deliveryVerified === true;
  const states = {
    queued:['任务已接收，等待派单。','受付済みです。割り当て待ちです。','The task is queued for dispatch.'],
    starting:['正在准备团队，还没有派单回执。','チームを準備中です。まだ受付の確認はありません。','The team is starting. Dispatch is not confirmed yet.'],
    awaiting_approval:['等待具体文件审批，请到团队任务台核对后决定是否写入。','ファイル操作の承認待ちです。チーム画面で内容をご確認ください。','The team is waiting for file approval. Review the proposed write in the team panel.'],
    interrupted:['执行中断，请核对外部状态。','処理が中断されました。実行状況をご確認ください。','The task was interrupted. Check the external agents before proceeding.'],
    cancel_requested:['已请求停止，仍在等确认。','停止の確認待ちです。','Cancellation was requested and is still unconfirmed.'],
    cancelled:['任务已取消，已写入的文件不会自动撤销。','中止しました。作成済みのファイルは残ります。','Cancelled. Existing writes were not rolled back.'],
    failed:['团队执行失败，请查看任务记录。','処理に失敗しました。履歴をご確認ください。','The task failed. Check the team log.'],
    finished:['执行结束，交付未全部核验，请人工检查。','処理が終了しましたが、納品の確認は未完了です。','The run ended without full delivery verification. Please check the files.'],
    completed: verified ? ['声明文件已核验，内容仍需复核。','成果物のファイル検証が完了しました。内容はご確認ください。','The output files passed verification. Their contents still need review.']
      : ['完成状态缺少核验依据。','完了の裏付けがありません。','Delivery remains unverified.'],
  };
  if (!['running','awaiting_approval'].includes(job.status))
    return states[job.status]?.[l] || ['状态待核对。','状況は未確認です。','Status is unconfirmed.'][l];
  const prefix = n ? ['已收到 '+n+' 份资料中 '+read+' 份的读取回执。','資料'+n+'件のうち、'+read+'件の読み取りを確認しました。','The team has read '+read+' of '+n+' source files. '][l] : '';
  if (job.status === 'awaiting_approval') {
    if (job.approvals?.length && !job.approvals.some(a=>a.supported && a.expiresAt>Date.now()))
      return prefix + ['当前动作不能放行，请检查任务台。','この操作は許可できません。チーム画面をご確認ください。','The current action cannot be approved. Check the team panel.'][l];
    return prefix + states.awaiting_approval[l];
  }
  if (job.word && job.runtimeStopped) return prefix + ['正在排版并核验 Word。','Word 文書を生成、検証中です。','Lingbo is rendering and checking the Word file.'][l];
  if (draft) return prefix + ['已有写入回执，交付核验尚未完成。','書き込みを確認しました。検証はまだ完了していません。','A write was recorded. Final verification is pending.'][l];
  return prefix + ['团队执行中，尚未确认文件写入。','処理中です。書き込みはまだ確認されていません。','The task is running. No file write is confirmed yet.'][l];
}

function sourceFacts(job, input) {
  if (!/\.(md|txt|csv)$/i.test(input.name) || path.basename(input.name)!==input.name || input.bytes>131072) return;
  const file=realTarget(path.join(job.cwd,input.name)), stat=fs.statSync(file);
  if (!stat.isFile() || stat.size!==input.bytes || stat.nlink!==1) return;
  const bytes=fs.readFileSync(file);
  if (sha(bytes)!==input.sha256) return;
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes).normalize('NFKC');
  return quoteFields(text);
}

function quoteReply(service, job, text, l) {
  const unknown=['无法从本轮已核对的原件确认，请查看原文。','今回の原本からは確認できません。原文をご確認ください。','I cannot confirm this from the verified sources. Please check the originals.'][l];
  if (!['running','awaiting_approval','completed','finished'].includes(job.status)) return spokenProgress(job,l);
  if (!job.inputs.length || job.inputs.length>2) return unknown;
  if (!job.inputs.every((_,i)=>job.readInputs?.includes(i)))
    return ['还没有收到全部资料的读取回执，暂时不能确认。','全資料の読み取りがまだ確認できていません。','I don’t have read receipts for all source files yet.'][l];
  try {
    service.workspace(job);
    let rows=job.inputs.map(input=>sourceFacts(job,input));
    if (rows.some(f=>!f)) return unknown;
    const ja=/日文|日语|日本語の見積|Japanese (?:quote|quotation|estimate)/i.test(text);
    const zh=/中文|中国語の見積|Chinese (?:quote|quotation|estimate)/i.test(text);
    if (ja!==zh) rows=rows.filter(r=>r.language===(ja?'ja':'zh'));
    const jpy=/日元|日本円|円建て|\bJPY\b|\byen\b/i.test(text);
    const cny=/人民币|人民元|\bCNY\b|\bRMB\b|\byuan\b/i.test(text);
    if (jpy!==cny) rows=rows.filter(r=>r.currency===(jpy?'JPY':'CNY'));
    if (!rows.length) return unknown;
    if (/便宜|安い|cheaper/i.test(text)) return new Set(rows.map(r=>r.currency)).size>1
      ? ['币种不同，未确认汇率和税费口径，不能直接判断哪份更便宜。','通貨が違うため、為替レートと課税条件を確認するまで比較できません。','The currencies differ. I need a confirmed exchange rate and tax basis to compare prices.'][l] : unknown;
    const fields = [
      [/运费|送料|freight|shipping/i,['运费','送料','shipping'],r=>r.freight],
      [/税|tax|vat/i,['税费','税金','tax'],r=>r.tax==='included'?['含税','税込み','included'][l]:r.tax==='excluded'?['未含税','税別','excluded'][l]:null],
      [/单价|単価|unit price/i,['单价','単価','unit price'],r=>r.unit+' '+r.currency],
      [/数量|quantit(?:y|ies)/i,['数量','数量','quantity'],r=>r.qty],
      [/交期|交付日期|納期|納品予定日|delivery|lead time/i,['交期','納期','delivery'],r=>r.date || (r.days && r.days+['天','日',' days'][l])],
      [/合计|合計|総額|total/i,['单价乘数量加运费','単価×数量と送料の合計','quantity times unit price plus shipping'],r=>r.total && r.total+' '+r.currency],
    ].filter(([pattern])=>pattern.test(text));
    if (!fields.length) return unknown;
    return rows.map((r,i)=>{
      const label=rows.length>1 && rows[0].currency===rows[1].currency ?
        (rows[0].language!==rows[1].language ? {zh:['中文报价','中国語の見積もり','Chinese quote'],ja:['日文报价','日本語の見積もり','Japanese quote'],en:['英文报价','英語の見積もり','English quote']}[r.language][l]:['第'+(i+1)+'份','見積もり'+(i+1),'Quote '+(i+1)][l]) :
        (r.currency==='CNY'?['人民币报价','人民元建て','CNY quote']:['日元报价','円建て','JPY quote'])[l];
      return label+['，','、',', '][l]+fields.map(([,labels,value])=>labels[l]+' '+(value(r)||['待确认','要確認','unconfirmed'][l])).join(['，','、',', '][l])+['。','。','.'][l];
    }).join(' ');
  } catch {return unknown;}
}

export function teamFollowup(feature, owner, raw, competing=()=>false) {
  if (!feature.service || !raw || raw.length>220) return '';
  const text=raw.normalize('NFKC').trim().replaceAll('’',"'");
  const facts=quote.test(text) && question.test(text);
  if (facts && /什么是|是什么意思|怎么计算|如何计算|とは何|what (?:is|are) (?:a |an )?(?:tax|vat|freight|shipping)\??$|how (?:does|do) .+ work/i.test(text)) return '';
  if (!facts && /how (?:is|are) (?:you|your day|things) (?:going|doing)|what(?:'s| is) left (?:in|of|on) /i.test(text)) return '';
  if ((!facts && !progress.test(text)) || action.test(text)) return '';
  const l=lang(text);
  const own=feature.service.followupIndex(owner);
  if (!own.length) return '';
  const named=own.filter(j=>j.outputs.some(n=>namesOutput(text,n)));
  if (!named.length && /\.(?:docx|md|csv|txt)\b/i.test(text)) return askWhich[l];
  const active=own.filter(j=>live.has(j.status));
  const explicit=/团队|チーム|\bteam\b|codex|harness/i.test(text);
  const recent=own.filter(j=>Date.now()-Date.parse(j.updatedAt)<=30*60*1000);
  const candidates=named.length?named:active.length?active:explicit?own:recent;
  if (!candidates.length) return '';
  if (!named.length && !explicit && competing()) return active.length?askWhich[l]:'';
  if (candidates.length!==1) return askWhich[l];
  const job=feature.service.find(owner,candidates[0].id);
  if (facts && !/报价|見積|quotes?|quotation|单价|単価|送料|运费|freight/i.test(job.request) &&
      !job.inputs.some(i=>/报价|見積|quote|quotation/i.test(i.name))) return '';
  if (live.has(job.status) && !feature.connected)
    return ['团队连接已断开，请重新核对状态。','接続が切れました。状態をご確認ください。','The team is disconnected. Current progress is unconfirmed.'][l];
  return facts ? quoteReply(feature.service,job,text,l) : spokenProgress(job,l);
}
