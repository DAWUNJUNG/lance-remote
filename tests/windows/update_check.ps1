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
    $dir = (Get-ItemProperty 'HKLM:\Software\TailRemote DAWUNJUNG').InstallLocation
    $cli = Join-Path $dir 'tailremote.com'
    function Version { (Get-Item (Join-Path $dir 'TailRemote.exe') -ErrorAction SilentlyContinue).VersionInfo.ProductVersion }
    function Answers { foreach ($i in 1..60) { & $cli status *> $null; if ($LASTEXITCODE -eq 0) { return $true }; Start-Sleep 1 }; $false }
    function Api([string]$path, [hashtable]$body) {
        $key = Get-ChildItem "$env:ProgramData\*TailRemote*" -Recurse -Filter local.key | Select-Object -First 1 | Get-Content -Raw
        $request = @{ Uri = "http://127.0.0.1:17581$path"; Headers = @{ 'X-TailRemote-Local' = $key.Trim(); Origin = 'http://127.0.0.1:17581' } }
        if ($body) { $request += @{ Method = 'Post'; ContentType = 'application/json'; Body = ($body | ConvertTo-Json) } }
        Invoke-RestMethod @request
    }
    # The version that runs, not only the one on disk; no copy of another version is left.
    function RunsFromInstallation {
        foreach ($i in 1..30) {
            $paths = @(Get-Process TailRemote -ErrorAction SilentlyContinue | ForEach-Object Path | Sort-Object -Unique)
            if ($paths.Count -eq 1 -and $paths[0] -eq (Join-Path $dir 'TailRemote.exe') -and
                (ServicePath) -like "*$dir\*" -and -not (Test-Path "$dir.previous")) { return $true }
            Start-Sleep 1
        }
        Write-Host "running: $paths; service: $(ServicePath); copy left: $(Test-Path "$dir.previous")"
        $false
    }
    function ServicePath { (Get-CimInstance Win32_Service -Filter "Name='TailRemote'").PathName }
    # The host may go on from its copy, but the next start uses the installation.
    function ServiceRestored {
        foreach ($i in 1..60) { if ((ServicePath) -notlike '*.previous\*') { return $true }; Start-Sleep 1 }
        Write-Host "service: $(ServicePath)"
        Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'TailRemote' } |
            ForEach-Object { Write-Host "running: $($_.ProcessId) $($_.CommandLine)" }
        foreach ($file in Get-ChildItem $dir -Recurse -File) {
            try { [IO.File]::Open($file.FullName, 'Open', 'ReadWrite', 'None').Close() } catch { Write-Host "in use: $($file.FullName) $_" }
        }
        $false
    }
    function WaitVersion([int]$seconds) { foreach ($i in 1..$seconds) { if ((Version) -eq $env:VERSION) { return $true }; Start-Sleep 1 }; $false }
    $newSetup = (Get-ChildItem $Release -Filter '*-setup.exe').FullName
    Check (Answers) 'the older host answers'
    Check ("$(Api /i18n-ko.js)" -match '[가-힣]') 'the language files are served'
    $before = Version
    Write-Host "installed: $before"

    $manifest = Join-Path $Release 'latest.json'
    $signed = [IO.File]::ReadAllText($manifest)
    [IO.File]::WriteAllText($manifest, $signed.Replace("`"$env:VERSION`"", '"99.0.0"'))
    $out = & $cli update 2>&1 | Out-String
    Check ($LASTEXITCODE -ne 0 -and $out -match 'not signed') "a changed manifest is refused: $($out.Trim())"
    [IO.File]::WriteAllText($manifest, $signed)

    $package = [IO.File]::ReadAllBytes($newSetup)
    [IO.File]::WriteAllBytes($newSetup, $package[0..($package.Length / 2)])
    & $cli update *> $null
    foreach ($i in 1..60) { $update = (Api /api/status).update; if ($update.state -eq 'error') { break }; Start-Sleep 1 }
    Check ($update.error -match 'SHA-256' -and (Version) -eq $before) "a truncated package is refused: $($update.error)"
    [IO.File]::WriteAllBytes($newSetup, $package)

    # A file that cannot be replaced stops the installer half way.
    $page = Get-ChildItem $dir -Recurse -Filter index.html | Select-Object -First 1
    $lock = [IO.File]::Open($page.FullName, 'Open', 'Read', 'Read')
    $p = Start-Process $newSetup -ArgumentList '/S' -PassThru
    $null = $p.Handle
    $ended = $p.WaitForExit(180000)
    $lock.Close()
    Check ($ended -and $p.ExitCode -ne 0 -and (Version) -eq $before) "a failed installation puts version $before back"
    Check (Answers) 'the previous host answers again'
    Check (ServiceRestored) 'its service starts from the installation again'

    # Setup is killed while it copies; then the same with the host gone too, as after a power loss.
    $whole = (Get-FileHash $page.FullName).Hash
    foreach ($powerLoss in $false, $true) {
        Restart-Service TailRemote
        $lock = [IO.File]::Open($page.FullName, 'Open', 'Read', 'Read')
        $p = Start-Process $newSetup -ArgumentList '/S' -PassThru
        foreach ($i in 1..600) { if ((ServicePath) -like '*.previous\*') { break }; Start-Sleep -Milliseconds 100 }
        Start-Sleep 1
        $copying = (ServicePath) -like '*.previous\*' -and -not $p.HasExited # the service repairs it right after
        & taskkill /F /T /PID $p.Id *> $null
        if ($powerLoss) { Get-Process TailRemote* | Stop-Process -Force }
        $lock.Close()
        Check $copying 'setup was killed while it copied'
        if ($powerLoss) {
            Remove-Item $page.FullName # what a half finished copy may leave
            Start-Sleep 2; Start-Service TailRemote # as Windows does when it starts
        }
        Check (Answers) "the previous host answers (power loss: $powerLoss)"
        Check ((ServiceRestored) -and (Version) -eq $before -and (Get-FileHash $page.FullName).Hash -eq $whole) `
            'and has put its installation back'
    }

    # Power fails while it copies, and the next setup fails too before anything was repaired: only the
    # copy is still whole, and it must survive.
    Restart-Service TailRemote
    $lock = [IO.File]::Open($page.FullName, 'Open', 'Read', 'Read')
    $p = Start-Process $newSetup -ArgumentList '/S' -PassThru
    foreach ($i in 1..600) { if ((ServicePath) -like '*.previous\*') { break }; Start-Sleep -Milliseconds 100 }
    Start-Sleep 1
    $copying = (ServicePath) -like '*.previous\*' -and -not $p.HasExited
    & taskkill /F /T /PID $p.Id *> $null
    Get-Process TailRemote* | Stop-Process -Force
    Check $copying 'setup was killed while it copied, and the host with it'
    $other = Get-ChildItem $dir -Recurse -Filter app.js | Select-Object -First 1
    $otherHash = (Get-FileHash $other.FullName).Hash
    Remove-Item $other.FullName
    $p = Start-Process $newSetup -ArgumentList '/S' -PassThru
    $null = $p.Handle
    $ended = $p.WaitForExit(240000)
    $lock.Close()
    Check ($ended -and $p.ExitCode -ne 0) 'the second setup fails as well'
    Check (Answers) 'the previous host answers after two broken updates'
    Check ((ServiceRestored) -and (Version) -eq $before -and (Get-FileHash $page.FullName).Hash -eq $whole -and
        (Test-Path $other.FullName) -and (Get-FileHash $other.FullName).Hash -eq $otherHash) 'and has put its installation back whole'

    $null = Api /api/settings @{ autoUpdate = $true }
    & $cli update
    Check ($LASTEXITCODE -eq 0) 'the signed update starts'
    Check (WaitVersion 120) "updated: $before -> $(Version)"
    Check ((RunsFromInstallation) -and (Answers) -and (Get-Service TailRemote).Status -eq 'Running') 'the updated host answers and its service runs'
    Check ((Api /api/status).autoUpdate -eq $true) 'the settings survived'

    $p = Start-Process $OldSetup -ArgumentList '/S' -PassThru
    $null = $p.Handle
    Check ($p.WaitForExit(180000) -and $p.ExitCode -eq 0 -and (Version) -eq $before) 'the older version is back for the next check'
    Check (WaitVersion 180) 'with nobody connected the update installs by itself'
    Check ((RunsFromInstallation) -and (Answers)) 'the host answers after the automatic update'
} finally {
    Stop-Process $server
}
