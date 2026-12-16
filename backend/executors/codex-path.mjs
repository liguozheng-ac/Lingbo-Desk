import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { workerEnvironment } from '../../runtime/worker-environment.mjs'

// The Store changes the version component of the app path on every upgrade.
// Resolve only this package family. Never fall back to a PATH lookup or to a
// guessed directory, and never overwrite a user's custom executable setting.
const storePath = /^[a-z]:\\Program Files\\WindowsApps\\OpenAI\.Codex_\d+\.\d+\.\d+\.\d+_(?:x64|arm64)__2p2nqsd0c76g0\\app\\resources\\codex\.exe$/i
const lookup = String.raw`
$ErrorActionPreference='Stop'
$p=@(Get-AppxPackage -Name OpenAI.Codex | Where-Object {
  $_.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' -and $_.Status -eq 'Ok'
})
if ($p.Count -ne 1) { exit 1 }
$file=Join-Path $p[0].InstallLocation 'app\resources\codex.exe'
$sig=Get-AuthenticodeSignature -LiteralPath $file
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.GetNameInfo('SimpleName',$false) -ne 'OpenAI OpCo, LLC') { exit 2 }
[Console]::Write($file)
`

async function registeredExecutable() {
  const shell = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const {stdout}=await promisify(execFile)(shell,['-NoProfile','-NonInteractive','-Command',lookup],{
    windowsHide:true,env:workerEnvironment(),timeout:10000,maxBuffer:4096,
  })
  return stdout.trim()
}

function regular(file) {
  try {return fs.lstatSync(file).isFile()} catch (e) {
    if (e.code==='ENOENT') return false
    throw e
  }
}

export async function resolveCodexPath(configured, locate=registeredExecutable, exists=regular) {
  if (typeof configured!=='string' || !configured) throw Error('未设置 Codex 路径')
  if (!storePath.test(configured) || exists(configured)) return configured
  try {
    const candidate=await locate()
    if (typeof candidate==='string' && storePath.test(candidate) && exists(candidate)) return candidate
  } catch {}
  throw Error('原 Codex 路径已失效，未找到可验证的已安装版本')
}
