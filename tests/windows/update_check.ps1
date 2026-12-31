#requires -Version 7.0
# Installs an older setup.exe on a disposable CI machine and lets it update itself to the release in
# -Release (packages plus signed latest.json), served locally under the real GitHub address.
param([Parameter(Mandatory)][string]$OldSetup, [Parameter(Mandatory)][string]$Release)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'CI only: this changes the hosts file and the trusted certificates' }
$root = Split-Path (Split-Path $PSScriptRoot)
$failed = [Collections.Generic.List[string]]::new() # goes on, so that one run shows everything that is wrong
function Check([bool]$ok, [string]$what) { if ($ok) { Write-Host "PASS: $what" } else { Write-Host "FAIL: $what"; $failed.Add($what) } }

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
        $key = Get-ChildItem "$env:ProgramData\*TailRemote*", "$env:LOCALAPPDATA\*TailRemote*" -Recurse -Filter local.key |
            Sort-Object LastWriteTime | Select-Object -Last 1 | Get-Content -Raw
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
    function RunsFromCopy {
        $service = Get-CimInstance Win32_Service -Filter "Name='TailRemote'"
        $service.State -eq 'Running' -and (Get-Process -Id $service.ProcessId -ErrorAction SilentlyContinue).Path -like '*.previous\*'
    }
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
    function WaitVersion([int]$seconds, [string]$wanted = $env:VERSION) {
        foreach ($i in 1..($seconds * 4)) { if ((Version) -eq $wanted) { return $true }; Start-Sleep -Milliseconds 250 }; $false
    }
    # Takes the hosts' port as soon as it is free: a new version that is installed but never answers.
    function BlockPort {
        $script = Join-Path $env:RUNNER_TEMP 'block.js'
        "const s = require('net').createServer(c => c.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}'));
         const go = () => s.listen(17581, '127.0.0.1');
         s.on('error', () => setTimeout(go, 5)).on('listening', () => console.log('port taken')); go();" | Set-Content $script
        Start-Process node -ArgumentList "`"$script`"" -PassThru -NoNewWindow
    }
    function UpdateFailed { # and says so without being asked
        foreach ($i in 1..60) {
            $update = try { (Api /api/status).update } catch { $null }
            if ($update.state -eq 'error' -and $update.error -match [regex]::Escape($env:VERSION)) { break }
            Start-Sleep 1
        }
        Write-Host "update: $($update | ConvertTo-Json -Compress)"
        Get-ChildItem "$env:ProgramData\*TailRemote*", "$env:LOCALAPPDATA\*TailRemote*" -Recurse -Filter settings.json |
            ForEach-Object { Write-Host "$_ $((Get-Content -Raw $_ | ConvertFrom-Json).attemptedUpdateVersion)" }
        (& $cli status | Out-String) -match "Update: .*$([regex]::Escape($env:VERSION))"
    }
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
        foreach ($i in 1..600) { if (RunsFromCopy) { break }; Start-Sleep -Milliseconds 100 }
        Start-Sleep 1
        $copying = (RunsFromCopy) -and -not $p.HasExited # the service repairs it right after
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
    foreach ($i in 1..600) { if (RunsFromCopy) { break }; Start-Sleep -Milliseconds 100 }
    Start-Sleep 1
    $copying = (RunsFromCopy) -and -not $p.HasExited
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

    # Setup is ended at the moment when the old host stops: the new start is not its business any more.
    $p = Start-Process $newSetup -ArgumentList '/S' -PassThru
    foreach ($i in 1..600) {
        $worker = Get-CimInstance Win32_Process -Filter "Name='TailRemote.exe'" | Where-Object CommandLine -match '--setup'
        if ($worker) { break }; Start-Sleep -Milliseconds 50
    }
    foreach ($i in 1..3000) { if ((Get-Service TailRemote).Status -ne 'Running') { break }; Start-Sleep -Milliseconds 10 }
    $stopped = (Get-Service TailRemote).Status
    Stop-Process -Id $worker.ProcessId, $p.Id -Force
    Check ($stopped -ne 'Running') "setup was killed while the old host stopped: $stopped"
    Check (Answers) 'a host answers without a restart'
    Check ((ServiceRestored) -and (Version) -eq $before) 'and the installation is whole'

    # A new version that does not answer is taken back, and is not tried again by itself.
    Restart-Service TailRemote
    Check (Answers) 'the host runs before the bad update'
    $null = Api /api/settings @{ autoUpdate = $true }
    $block = BlockPort
    & $cli update
    Check (WaitVersion 120) 'the version that will not answer is installed'
    Check (WaitVersion 120 $before) "and version $before is put back"
    Stop-Process $block
    Check ((RunsFromInstallation) -and (Answers)) 'the previous host answers again'
    Check ((Get-ItemProperty 'HKLM:\Software\TailRemote DAWUNJUNG').Version -eq $before) 'the registered version is right'
    Check (UpdateFailed) 'the failed update is reported'
    Start-Sleep 90 # the automatic update starts after a minute without a viewer
    Check ((Version) -eq $before -and (Answers)) 'the failed version is not installed again by itself'

    & $cli update
    Check ($LASTEXITCODE -eq 0) 'the signed update starts when somebody asks for it'
    Check (WaitVersion 120) "updated: $before -> $(Version)"
    Check ((RunsFromInstallation) -and (Answers) -and (Get-Service TailRemote).Status -eq 'Running') 'the updated host answers and its service runs'
    Check ((Api /api/status).autoUpdate -eq $true) 'the settings survived'

    Start-Sleep 12 # a version that keeps running counts as installed
    $p = Start-Process $OldSetup -ArgumentList '/S' -PassThru
    $null = $p.Handle
    Check ($p.WaitForExit(180000) -and $p.ExitCode -eq 0 -and (Version) -eq $before) 'the older version is back for the next check'
    Check (WaitVersion 180) 'with nobody connected the update installs by itself'
    Check ((RunsFromInstallation) -and (Answers)) 'the host answers after the automatic update'

    # The setup without a service, cut short while it copies: the next logon repairs it.
    function Logon([string]$hive) { # runs what Windows would run
        $command = (Get-ItemProperty "${hive}:\Software\Microsoft\Windows\CurrentVersion\RunOnce").'!TailRemoteUpdate'
        Write-Host "at logon: $command"
        if ($command -match '^"(.+)" (.+)$') { Start-Process $Matches[1] -ArgumentList $Matches[2] }
    }
    $p = Start-Process $OldSetup -ArgumentList '/S', '--no-remote-unlock' -PassThru
    $null = $p.Handle
    Check ($p.WaitForExit(180000) -and $p.ExitCode -eq 0 -and -not (Get-Service TailRemote -ErrorAction SilentlyContinue) -and (Answers)) 'the older version runs without a service'
    $null = Api /api/settings @{ autoUpdate = $false }
    $lock = [IO.File]::Open($page.FullName, 'Open', 'Read', 'Read')
    $p = Start-Process $newSetup -ArgumentList '/S' -PassThru
    foreach ($i in 1..600) { if (-not (Get-Process TailRemote* | Where-Object Path -like "$dir\*")) { break }; Start-Sleep -Milliseconds 100 }
    Start-Sleep 1
    $copying = -not $p.HasExited -and (Test-Path "$dir.previous")
    & taskkill /F /T /PID $p.Id *> $null
    $lock.Close()
    Check $copying 'setup was killed while it copied'
    Remove-Item $page.FullName
    Logon HKLM
    Check ((Answers) -and (WaitVersion 30 $before) -and (Get-FileHash $page.FullName).Hash -eq $whole) 'the next logon puts the old version back and starts it'
    $p = Start-Process $newSetup -ArgumentList '/S' -PassThru
    $null = $p.Handle
    Check ($p.WaitForExit(180000) -and $p.ExitCode -eq 0 -and (Version) -eq $env:VERSION -and (Answers)) 'and the next setup installs'

    # The setup window without the service: this is what it starts as administrator.
    $p = Start-Process $OldSetup -ArgumentList '/S', '--no-remote-unlock' -PassThru
    $null = $p.Handle
    Check ($p.WaitForExit(180000) -and $p.ExitCode -eq 0 -and (Version) -eq $before -and (Answers)) 'the older version runs without a service again'
    $newFiles = Join-Path $env:RUNNER_TEMP 'new-files'
    Expand-Archive (Get-ChildItem $Release -Filter '*.zip').FullName $newFiles
    $windowSetup = (Get-ChildItem $newFiles -Recurse -Filter TailRemote.exe).FullName
    $block = BlockPort
    $p = Start-Process $windowSetup -ArgumentList '--setup', '--run-install', "`"$dir`"", '0', '0' -PassThru
    $null = $p.Handle
    $ended = $p.WaitForExit(240000)
    Stop-Process $block
    Check ($ended -and $p.ExitCode -ne 0 -and (Version) -eq $before) "the setup window takes back a version that does not answer: exit $($p.ExitCode)"
    Start-Process (Join-Path $dir 'TailRemote.exe') -ArgumentList '--tray' # as the window does
    Check (Answers) 'the previous host answers again'
    $p = Start-Process $windowSetup -ArgumentList '--setup', '--run-install', "`"$dir`"", '0', '0' -PassThru
    $null = $p.Handle
    Check ($p.WaitForExit(240000) -and $p.ExitCode -eq 0 -and (Version) -eq $env:VERSION -and (Answers)) 'and installs one that does'

    # The window itself, without the service.
    Add-Type -Namespace Win -Name Api -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowW(string name, string title);
[DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
'@
    function SetupWindow { [Win.Api]::FindWindowW('TailRemote.SetupWindow', [NullString]::Value) }
    function Click([int]$id) { $null = [Win.Api]::PostMessageW((SetupWindow), 0x111, $id, 0) }
    function OldWithoutService {
        $p = Start-Process $OldSetup -ArgumentList '/S', '--no-remote-unlock' -PassThru
        $null = $p.Handle
        $p.WaitForExit(180000) -and $p.ExitCode -eq 0 -and (Version) -eq $before -and (Answers)
    }
    Check (OldWithoutService) 'the older version is back for the setup window'
    $p = Start-Process $windowSetup -ArgumentList '--setup' -PassThru
    foreach ($i in 1..60) { if ((SetupWindow) -ne 0) { break }; Start-Sleep -Milliseconds 250 }
    Click 11 # without the service
    Click 15
    $null = [Win.Api]::PostMessageW((SetupWindow), 0x10, 0, 0) # Alt+F4
    Check ((WaitVersion 60) -and -not $p.HasExited) 'closing the setup window while it installs is ignored'
    foreach ($i in 1..90) { if ($p.HasExited) { break }; $null = [Win.Api]::PostMessageW((SetupWindow), 0x10, 0, 0); Start-Sleep 1 }
    Check ($p.HasExited -and (Answers) -and -not (Test-Path "$dir.previous")) 'it closes at the end, and the new version answers'

    Check (OldWithoutService) 'the older version is back once more'
    $lock = [IO.File]::Open($page.FullName, 'Open', 'Read', 'Read')
    # Not elevated, as when a person opens it, so that it starts a worker that is. UAC does not apply to the
    # account that the runner uses.
    $password = ConvertTo-SecureString "Tr-$(New-Guid)" -AsPlainText -Force
    $null = New-LocalUser tr-test -Password $password
    Add-LocalGroupMember Administrators tr-test
    $windowProcess = Start-Process $windowSetup -ArgumentList '--setup' -WorkingDirectory C:\ -PassThru `
        -Credential ([PSCredential]::new("$env:COMPUTERNAME\tr-test", $password))
    foreach ($i in 1..60) { if ((SetupWindow) -ne 0) { break }; Start-Sleep -Milliseconds 250 }
    Click 11
    Click 15
    foreach ($i in 1..600) {
        $worker = Get-CimInstance Win32_Process -Filter "Name='TailRemote.exe'" | Where-Object CommandLine -match '--run-install'
        if ($worker -and (Test-Path "$dir.previous") -and -not (Get-Process TailRemote | Where-Object Path -like "$dir\*")) { break }
        Start-Sleep -Milliseconds 50
    }
    Write-Host "worker: $($worker.ProcessId), window: $(SetupWindow), its process: $($windowProcess.Id) $($windowProcess.HasExited)"
    Start-Sleep 1
    if ($worker) { Stop-Process -Id $worker.ProcessId -Force }
    $lock.Close()
    Check ($null -ne $worker) 'the worker of the setup window was killed while it copied'
    foreach ($i in 1..60) {
        $runs = "$(Get-NetTCPConnection -LocalPort 17581 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { (Get-Process -Id $_.OwningProcess).Path })"
        if ($runs) { break }
        Start-Sleep 1
    }
    if (-not $runs) {
        Get-CimInstance Win32_Process -Filter "Name like 'TailRemote%'" | Format-Table ProcessId, ParentProcessId, CommandLine -AutoSize | Out-String -Width 250 | Write-Host
        Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = (Get-Date).AddMinutes(-3) } -ErrorAction SilentlyContinue | Select-Object -First 5 | Format-List ProviderName, Message | Out-String | Write-Host
    }
    Check ($runs -like '*.previous\TailRemote.exe*') "the previous version runs again without a new logon after $i s: $runs"
    $null = [Win.Api]::PostMessageW((SetupWindow), 0x10, 0, 0)
    Remove-Item $page.FullName # what a half finished copy may leave
    $block = BlockPort
    $p = Start-Process $windowSetup -ArgumentList '--setup', '--run-install', "`"$dir`"", '0', '0' -PassThru
    $null = $p.Handle
    $ended = $p.WaitForExit(240000)
    Stop-Process $block
    Check ($ended -and $p.ExitCode -ne 0 -and (Version) -eq $before -and (Get-FileHash $page.FullName).Hash -eq $whole) `
        'the next setup fails too and puts the whole old version back'
    Start-Process (Join-Path $dir 'TailRemote.exe') -ArgumentList '--tray'
    Check (Answers) 'which answers'

    Start-Process (Join-Path $dir 'TailRemote.exe') -ArgumentList '--setup', '--uninstall', '/VERYSILENT'
    foreach ($i in 1..60) { if (-not (Test-Path "HKLM:\Software\TailRemote DAWUNJUNG")) { break }; Start-Sleep 1 }
    Check (-not (Test-Path 'HKLM:\Software\TailRemote DAWUNJUNG')) 'uninstalled'

    # The zip, unpacked anywhere and started by hand.
    $oldZip = (Get-ChildItem (Split-Path $OldSetup) -Filter '*.zip').FullName
    $portable = Join-Path $env:RUNNER_TEMP 'portable'
    function OldPortable {
        Get-Process TailRemote* | Stop-Process -Force; Start-Sleep 1
        Expand-Archive $oldZip $portable -Force
        Start-Process $cli.Replace('tailremote.com', 'TailRemote.exe') -ArgumentList '--tray'
        (Answers) -and (Version) -eq $before
    }
    Expand-Archive $oldZip $portable
    $cli = (Get-ChildItem $portable -Recurse -Filter tailremote.com).FullName
    $dir = Split-Path $cli
    $page = Get-ChildItem $dir -Recurse -Filter index.html | Select-Object -First 1
    Check (OldPortable) 'the older portable host answers'
    & $cli update
    Check ((WaitVersion 120) -and (Answers)) 'the portable host updates itself'
    foreach ($i in 1..30) { if (-not (Test-Path "$dir.previous")) { break }; Start-Sleep 1 }
    Check (-not (Test-Path "$dir.previous") -and -not (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce').'!TailRemoteUpdate') 'and leaves nothing behind'

    Check (OldPortable) 'the older portable host is back'
    $lock = [IO.File]::Open($page.FullName, 'Open', 'Read', 'Read')
    & $cli update
    foreach ($i in 1..1200) { if ((Test-Path "$dir.previous") -and -not (Get-Process TailRemote -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 100 }
    Start-Sleep 1
    $updater = Get-Process TailRemote-updater -ErrorAction SilentlyContinue
    $updater | Stop-Process -Force
    $lock.Close()
    Check ($null -ne $updater) 'the updater was killed while it copied'
    Remove-Item $page.FullName
    Logon HKCU
    Check ((Answers) -and (WaitVersion 30 $before) -and (Get-FileHash $page.FullName).Hash -eq $whole) 'the next logon puts the old version back and starts it'

    Check (OldPortable) 'the older portable host runs before the bad update'
    $block = BlockPort
    & $cli update
    Check (WaitVersion 120) 'the version that will not answer is unpacked'
    Start-Sleep 2
    foreach ($i in 1..6000) { if (-not (Get-Process TailRemote -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 20 }
    Stop-Process $block
    Check ((WaitVersion 60 $before) -and (Answers)) 'the previous portable host is back and answers'
    Check (UpdateFailed) 'the failed update is reported'
} finally {
    Stop-Process $server
}
if ($failed) { throw "$($failed.Count) checks failed: $($failed -join '; ')" }
