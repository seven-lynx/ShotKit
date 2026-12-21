# verify-bundle.ps1 - the req-8 clean-host bundle check, run by hand against an
# unpacked release archive (or this checkout) on a Windows host.
#
# It strips PATH to the system directories (no Android SDK, no npm globals, no
# Playwright), runs one web screenshot job and one android screenshot job, and
# fails unless both produce a PNG plus an ok manifest.
#
# Usage (from the unpacked archive root):
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify-bundle.ps1 -DeviceSerial R5CR11KBNYH
param(
    [Parameter(Mandatory = $true)][string]$DeviceSerial,
    [string]$OutDir = (Join-Path $env:TEMP ("shotkit-bundle-" + [guid]::NewGuid().ToString('N').Substring(0, 8))),
    [string]$Url = 'https://example.com/'
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe).Source
$cli = Join-Path $repo 'src\cli.js'

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$webJob = Join-Path $OutDir 'web.json'
$androidJob = Join-Path $OutDir 'android.json'
Set-Content -Encoding ascii -Path $webJob -Value ('{{ "id": "bundle-web", "target": "web", "mode": "screenshot", "url": "{0}" }}' -f $Url)
Set-Content -Encoding ascii -Path $androidJob -Value ('{{ "id": "bundle-android", "target": "android", "mode": "screenshot", "device": "{0}" }}' -f $DeviceSerial)

# The clean-host PATH: system directories only.
$systemPath = ($env:SystemRoot + '\System32;' + $env:SystemRoot)
function Invoke-Clean([string]$label, [string]$job, [string]$out) {
    Write-Host "== $label (PATH stripped to system directories) =="
    $prev = $env:PATH
    $env:PATH = $systemPath
    try {
        # cmd redirection keeps PS 5.1 from promoting the tool's stderr logs
        # into NativeCommandError records under ErrorActionPreference=Stop.
        $stdout = cmd /c "`"$node`" `"$cli`" run --job `"$job`" --out `"$out`" --json 2>nul"
        $code = $LASTEXITCODE
    } finally {
        $env:PATH = $prev
    }
    if ($code -ne 0) {
        Write-Host "FAIL: $label exited $code"
        Write-Host $stdout
        exit 1
    }
    $manifest = $stdout | ConvertFrom-Json
    if (-not $manifest.ok) {
        Write-Host "FAIL: $label manifest not ok: $($manifest.error | ConvertTo-Json -Compress)"
        exit 1
    }
    $png = Join-Path $out $manifest.artifacts[0].path
    if (-not (Test-Path $png)) {
        Write-Host "FAIL: $label artifact $png missing"
        exit 1
    }
    Write-Host "ok: $label -> $png ($($manifest.artifacts[0].bytes) bytes, sha256 $($manifest.artifacts[0].sha256.Substring(0,12))...)"
}

Invoke-Clean 'web screenshot' $webJob (Join-Path $OutDir 'web')
Invoke-Clean 'android screenshot' $androidJob (Join-Path $OutDir 'android')
Write-Host "bundle check passed; output under $OutDir"
