import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { exportWord } from '../source-bundles.mjs';
import { summaryIssue } from './team-summary.mjs';
import { checkSourceEntries } from '../task-routing.mjs';
import { reportIssue } from '../report-review.mjs';
import { parseQuoteFacts, freightConflict } from '../quote-review.mjs';
import { realTarget, hashFile, sha } from '../work-policy.mjs';

export function outputNames(value) {
  if (!Array.isArray(value) || !value.length || value.length > 5 || new Set(value.map(v => typeof v === 'string' ? v.toLowerCase() : v)).size !== value.length || value.some(n => typeof n !== 'string' || n.length > 100 || !/^[^<>:"/\\|?*\x00-\x1f]+\.(md|txt|csv|docx|xlsx|pptx|pdf)$/i.test(n) || n.includes('..') || /[. ]$/.test(n) || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(n))) throw new Error('请声明 1～5 个有效产物文件名，不包含子目录');
  return value;
}
export function inputManifest(cwd, outputs, count, names) {
  const files = fs.readdirSync(cwd, { withFileTypes: true });
  checkSourceEntries(files,count);
  if (names) checkSourceEntries(files,count,names);
  if (files.length > 100) throw new Error('请选择最多 100 项的具体资料目录');
  const manifest = [];
  for (const entry of files) {
    if (outputs.some(n => n.toLowerCase() === entry.name.toLowerCase())) throw new Error('预期产物已存在，请换一个新文件名');
    if (!entry.isFile()) throw new Error('当前团队入口使用平铺资料目录，请将本轮资料放入一个只含文件的目录');
    const file = realTarget(path.join(cwd, entry.name)), stat = fs.statSync(file);
    if (stat.size > 10 * 1024 * 1024) throw new Error('单份资料不能超过 10 MB');
    manifest.push({ name: entry.name, bytes: stat.size, sha256: hashFile(file) });
  }
  return manifest;
}
const textQuote = /\.(?:txt|md|csv)$/i;
export function teamWordPlan(outputs) {
  if (outputs.every(n => textQuote.test(n))) return null;
  const output = outputs.find(n => /\.docx$/i.test(n));
  const source = outputs.find(n => /\.md$/i.test(n));
  if (!source || !output || outputs.length !== 2 || source.slice(0,-3) !== output.slice(0,-5) ||
      outputs.some(name=>/\p{C}/u.test(name)||name!==name.trim()))
    throw Error('团队可新建文本，或同时交付同名 .md 和 .docx。只需 Word 时请使用普通工作。');
  return { source, output };
}

// No model writes binary files. Only the exact approved, read-back source can
// be rendered. Never pass a user-controlled path to the export subprocess.
export async function deliverTeamWord(job, checkAccess) {
  const { source, output } = teamWordPlan(job.outputs);
  const draft = path.join(job.cwd, source), target = path.join(job.cwd, output);
  function checkedDraft() {
    checkAccess();
    const plan = job.word;
    if (job.cancelRequested || job.status !== 'running' || !job.runtimeStopped ||
        plan.source !== source || plan.output !== output || fs.existsSync(realTarget(target)) ||
        !job.fileEvidence.some(e => e.operation === 'write' && e.path === draft &&
          e.callId === plan.callId && e.conversation === plan.conversation) ||
        !verifyTeamArtifacts({ ...job, outputs:[source] }).verified) throw Error('未通过 Word 交付前检查');
    const bytes = fs.readFileSync(realTarget(draft));
    if (bytes.length > 131072 || sha(bytes) !== plan.approvedHash) throw Error('草稿已变化');
    return bytes;
  }
  const bytes = checkedDraft();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-team-word-'));
  const input = path.join(temp,'approved.md'), doc = path.join(temp,'checked.docx');
  try {
    fs.writeFileSync(input, bytes, {flag:'wx'});
    await exportWord(input, doc, undefined, undefined, undefined, {verify:true});
    const result = fs.readFileSync(doc);
    if (!result.length || result.length > 10 * 1024 * 1024) throw Error('Word 大小无效');
    checkedDraft();
    fs.writeFileSync(target, result, {flag:'wx'});
    const digest = sha(result);
    if (hashFile(realTarget(target)) !== digest) throw Error('Word 回读不一致');
    job.word.renderedHash = digest;
    for (const operation of ['write','read'])
      job.fileEvidence.push({operation, path:target, via:'lingbo-word', sha256:digest});
  } finally {
    for (const file of [input, doc]) if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(temp);
  }
}
export function checkTeamQuote(job,name,content) {
  if(!textQuote.test(name))return '';
  const issue = reportIssue(content);
  if(issue || job.inputs?.length!==2)return issue;
  const rows=[];
  for(const input of job.inputs){
    if(!textQuote.test(input.name)||path.basename(input.name)!==input.name||input.bytes>131072)return '';
    try{
      const source=realTarget(path.join(job.cwd,input.name)),stat=fs.statSync(source);
      if(!stat.isFile()||stat.size!==input.bytes||stat.size>131072)return '';
      const bytes=fs.readFileSync(source);
      if(sha(bytes)!==input.sha256)return '';
      const row=parseQuoteFacts(bytes.toString('utf8'));
      if(!row)return '';
      rows.push(row);
    }catch{return '';}
  }
  return freightConflict(content,rows);
}

export function verifyTeamArtifacts(job) {
  const inputsUnchanged = job.inputs.every(input => {
    try { const file = realTarget(path.join(job.cwd, input.name)); return fs.statSync(file).isFile() && hashFile(file) === input.sha256; } catch { return false; }
  });
  const artifacts = [];
  let conflict='';
  for (const name of job.outputs) {
    const file = realTarget(path.join(job.cwd, name));
    if (!fs.existsSync(file)) continue;
    const stat = fs.statSync(file), evidence = job.fileEvidence.filter(e => e.path === file);
    if (stat.isFile() && stat.size > 0 && stat.size <= 10 * 1024 * 1024 && evidence.some(e => e.operation === 'write') && evidence.some(e => e.operation === 'read')) {
      const bytes=fs.readFileSync(file);
      if (/\.docx$/i.test(name) && (sha(bytes) !== job.word?.renderedHash ||
          !['read','write'].every(op => evidence.some(e => e.via === 'lingbo-word' && e.operation === op && e.sha256 === job.word.renderedHash)))) continue;
      if (name === job.word?.source && sha(bytes) !== job.word.approvedHash) continue;
      if(textQuote.test(name)&&bytes.length<=131072)conflict ||= checkTeamQuote(job,name,bytes.toString('utf8'));
      if(textQuote.test(name))conflict ||= summaryIssue(job,name,bytes.length<=131072?bytes.toString('utf8'):'');
      artifacts.push({ name, bytes: bytes.length, sha256: sha(bytes) });
    }
  }
  return { verified: !conflict && inputsUnchanged && artifacts.length === job.outputs.length, inputsUnchanged, artifacts, ...(conflict?{conflict}:{}), limitation: conflict || '已核对新文件存在、非空、读写工具回执、SHA256 与输入原件；内容质量和专业结论仍需人工复核。' };
}
