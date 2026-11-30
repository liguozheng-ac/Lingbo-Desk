import fs from 'node:fs';
import path from 'node:path';
import { realTarget, hashFile } from '../work-policy.mjs';

export function outputNames(value) {
  if (!Array.isArray(value) || !value.length || value.length > 5 || new Set(value.map(v => typeof v === 'string' ? v.toLowerCase() : v)).size !== value.length || value.some(n => typeof n !== 'string' || n.length > 100 || !/^[^<>:"/\\|?*\x00-\x1f]+\.(md|txt|csv|docx|xlsx|pptx|pdf)$/i.test(n) || n.includes('..') || /[. ]$/.test(n) || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(n))) throw new Error('请声明 1～5 个有效产物文件名，不包含子目录');
  return value;
}
export function inputManifest(cwd, outputs) {
  const files = fs.readdirSync(cwd, { withFileTypes: true });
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
export function verifyTeamArtifacts(job) {
  const inputsUnchanged = job.inputs.every(input => {
    try { const file = realTarget(path.join(job.cwd, input.name)); return fs.statSync(file).isFile() && hashFile(file) === input.sha256; } catch { return false; }
  });
  const artifacts = [];
  for (const name of job.outputs) {
    const file = realTarget(path.join(job.cwd, name));
    if (!fs.existsSync(file)) continue;
    const stat = fs.statSync(file), evidence = job.fileEvidence.filter(e => e.path === file);
    if (stat.isFile() && stat.size > 0 && stat.size <= 10 * 1024 * 1024 && evidence.some(e => e.operation === 'write') && evidence.some(e => e.operation === 'read')) artifacts.push({ name, bytes: stat.size, sha256: hashFile(file) });
  }
  return { verified: inputsUnchanged && artifacts.length === job.outputs.length, inputsUnchanged, artifacts, limitation: '已核对新文件存在、非空、读写工具回执、SHA256 与输入原件；内容质量和专业结论仍需人工复核。' };
}
