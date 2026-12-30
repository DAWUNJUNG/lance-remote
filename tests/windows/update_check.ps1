#requires -Version 7.0
# Installs an older setup.exe on a disposable CI machine and lets it update itself to the release in
# -Release (packages plus signed latest.json), served locally under the real GitHub address.
param([Parameter(Mandatory)][string]$OldSetup, [Parameter(Mandatory)][string]$Release)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'CI only: this changes the hosts file and the trusted certificates' }
$root = Split-Path (Split-Path $PSScriptRoot)
function Check([bool]$ok, [string]$what) { if (-not $ok) { throw "FAIL: $what" }; Write-Host "PASS: $what" }

$tls = Join-Path $env:RUNNER_TEMP 'tls'
New-Item -ItemType Directory -Force $tls | Out-Null
& "$env:ProgramFiles\Git\usr\bin\openssl.exe" req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=github.com' `
    -addext 'subjectAltName=DNS:github.com' -keyout "$tls\key.pem" -out "$tls\cert.pem" 2>$null
Import-Certificate "$tls\cert.pem" -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
Add-Content "$env:SystemRoot\System32\drivers\etc\hosts" "`r`n127.0.0.1 github.com"
$server = Start-Process node -ArgumentList "`"$root\scripts\fake-release-server.mjs`" `"$Release`" `"$tls\cert.pem`" `"$tls\key.pem`"" `
    -PassThru -NoNewWindow
try {
    $p = Start-Process $OldSetup -ArgumentList '/S', '--remote-unlock' -PassThru
    $null = $p.Handle
    Check ($p.WaitForExit(180000) -and $p.ExitCode -eq 0) 'the older version installs'
    $cli = Join-Path (Get-ItemProperty 'HKLM:\Software\TailRemote').InstallLocation 'tailremote.com'
    foreach ($i in 1..60) { & $cli status *> $null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep -Milliseconds 500 }
    $before = "$(& $cli version)"
    Write-Host "installed: $before"

    $manifest = Join-Path $Release 'latest.json'
    $signed = [IO.File]::ReadAllText($manifest)
    [IO.File]::WriteAllText($manifest, $signed.Replace("`"$env:VERSION`"", '"99.0.0"'))
    $out = & $cli update 2>&1 | Out-String
    Check ($LASTEXITCODE -ne 0 -and $out -match 'not signed') "a changed manifest is refused: $($out.Trim())"
    [IO.File]::WriteAllText($manifest, $signed)

    & $cli update
    Check ($LASTEXITCODE -eq 0) 'the signed update starts'
    foreach ($i in 1..120) {
        $now = try { "$(& $cli version 2>$null)" } catch { '' }
        if ($now -match [regex]::Escape($env:VERSION)) { break }
        Start-Sleep 1
    }
    Check ($now -match [regex]::Escape($env:VERSION)) "updated: $before -> $now"
    foreach ($i in 1..60) {
        $page = try { Invoke-WebRequest http://127.0.0.1:17581/ -SkipHttpErrorCheck -TimeoutSec 5 } catch { $null }
        if ($page) { break }; Start-Sleep 1
    }
    Check ($page.StatusCode -eq 200 -and (Get-Service TailRemote).Status -eq 'Running') 'the updated host answers and its service runs'
} finally {
    Stop-Process $server
}
