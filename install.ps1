# Run from a local checkout of Loong-qin/CoreLatex-MCP.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('codex','claude-desktop','cursor')]
  [string]$Client
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'CoreLatex Desktop requires Windows.' }

# Prefer the runtime maintained alongside the desktop app. The NSIS installer
# records its custom destination using the current user's 32-bit registry view.
function Get-CoreLatexNodeCandidates {
  $hive = $null
  try {
    $hive = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
      [Microsoft.Win32.RegistryHive]::CurrentUser, [Microsoft.Win32.RegistryView]::Registry32)
    $key = $hive.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall\CoreLatex')
    if ($key) {
      try {
        $root = $key.GetValue('InstallLocation')
        if ($root -and [IO.Path]::IsPathRooted($root)) { Join-Path $root 'runtime\node\node.exe' }
      } finally { $key.Dispose() }
    }
  } catch [System.Security.SecurityException], [System.UnauthorizedAccessException] {
    # A restricted host may only allow lookup in the standard install paths.
  } finally { if ($hive) { $hive.Dispose() } }
  if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs\CoreLatex\runtime\node\node.exe' }
  if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'nodejs\node.exe' }
  Get-Command node.exe -All -CommandType Application -ErrorAction SilentlyContinue |
    ForEach-Object { $_.Source }
}

$node = $null
foreach ($candidate in (Get-CoreLatexNodeCandidates | Select-Object -Unique)) {
  if ($candidate -notmatch '^[a-z]:\\' -or $candidate -match '\\(WindowsApps|Temp)\\' -or
      !(Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
  $version = & $candidate --version
  if ($LASTEXITCODE -eq 0 -and $version -match '^v(\d+)\.' -and [int]$Matches[1] -ge 24) {
    $node = $candidate
    break
  }
}
if (!$node) { throw 'Install CoreLatex Desktop or a permanent Node.js 24+ runtime first.' }

# The Node entry point also verifies the installed stdio server and tool count.
& $node (Join-Path $PSScriptRoot 'install.mjs') --client $Client.ToLowerInvariant()
if ($LASTEXITCODE -ne 0) { throw 'CoreLatex MCP installation failed.' }
