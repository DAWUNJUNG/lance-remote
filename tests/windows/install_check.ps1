#requires -Version 7.0
# Installs the packaged setup.exe on a disposable CI machine: it must leave the upstream TailRemote
# alone, then install, answer on its port, survive a service restart and uninstall cleanly.
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'CI only: this installs a service' }
$Setup = (Resolve-Path $Setup).Path
$key = 'HKLM:\Software\TailRemote'
function Check([bool]$ok, [string]$what) { if (-not $ok) { throw "FAIL: $what" }; Write-Host "PASS: $what" }
function RunSetup([string[]]$options) {
    # Not -Wait: that also waits for the tray app which setup leaves running.
    $p = Start-Process $Setup -ArgumentList $options -PassThru
    $null = $p.Handle # keeps the exit code readable
    if (-not $p.WaitForExit(180000)) { throw "setup $options did not finish" }
    $p.ExitCode
}
function Page([string]$path = '/') {
    foreach ($i in 1..60) {
        $r = try { Invoke-WebRequest "http://127.0.0.1:17581$path" -SkipHttpErrorCheck -TimeoutSec 5 } catch { $null }
        if ($r) { return $r }
        Start-Sleep -Milliseconds 500
    }
}

# Another build, first only registered as installed and then only as a service.
$other = Join-Path $env:RUNNER_TEMP 'other'
New-Item -ItemType Directory $other | Out-Null
$exe = Join-Path $other 'TailRemote.exe'
Copy-Item "$env:SystemRoot\System32\cmd.exe" $exe
New-Item $key -Force | Out-Null
Set-ItemProperty $key InstallLocation $other
Check ((RunSetup '/S') -ne 0) 'setup refuses beside another installed build'
Check ((Get-ItemProperty $key).InstallLocation -eq $other -and (Test-Path $exe)) 'the other installation is unchanged'
Remove-Item $key -Recurse
New-Service TailRemote -BinaryPathName "`"$exe`" /c exit" -StartupType Manual | Out-Null
Check ((RunSetup '/S') -ne 0) 'setup refuses beside the service of another build'
Check ((Get-CimInstance Win32_Service -Filter "Name='TailRemote'").PathName -like "*$exe*") 'the other service is unchanged'
Check (-not (Test-Path "$env:ProgramFiles\Lance Remote*")) 'nothing was installed'
Remove-Service TailRemote

# What the upstream build leaves behind: it turns Direct mode on by itself when Tailscale is missing.
$data = Join-Path $env:ProgramData 'TailRemote'
New-Item -ItemType Directory $data -Force | Out-Null
'{"directNetwork":{"enabled":true,"port":7444,"token":"ABCD23"}}' | Set-Content (Join-Path $data 'settings.json')
Check ((RunSetup '/S', '--remote-unlock') -eq 0) 'setup installs'
$dir = (Get-ItemProperty 'HKLM:\Software\Lance Remote').InstallLocation
$service = Get-CimInstance Win32_Service -Filter "Name='Lance Remote'"
Check ($service.StartMode -eq 'Auto' -and $service.State -eq 'Running') 'the service runs and starts with Windows'
$page = Page
Check ($page.StatusCode -eq 403) "a local request without the key is refused: $($page.StatusCode)"
Check ("$($page.Headers['X-Frame-Options'])" -eq 'SAMEORIGIN') 'pages may be framed by the same origin only'
$version = (Get-Item (Join-Path $dir 'LanceRemote.exe')).VersionInfo.ProductVersion
Check ($version -eq $env:VERSION) "installed version: $version"
Check (-not (Get-NetTCPConnection -State Listen -LocalPort 7444 -ErrorAction SilentlyContinue)) 'the Direct port stays closed, although upstream had opened it'
$direct = (Invoke-RestMethod 'http://127.0.0.1:17581/api/status' -Headers @{ 'X-TailRemote-Local' = (Get-Content (Join-Path $data 'local.key') -Raw).Trim() }).direct
Check ($direct.turnedOff -and -not $direct.enabled) 'and the panel is told so'
& (Join-Path $dir 'lance-remote.com') status
Check ($LASTEXITCODE -eq 0) 'the host answers its own command line'
Restart-Service 'Lance Remote'
Check ((Page).StatusCode -eq 403) 'answers again after a service restart'
foreach ($part in 'the service', 'the host') {
    $processes = Get-CimInstance Win32_Process -Filter "Name='LanceRemote.exe'"
    $victim = $processes | Where-Object CommandLine -Like $(if ($part -eq 'the service') { '*--service*' } else { '*--host*' })
    Stop-Process -Id $victim.ProcessId -Force
    foreach ($i in 1..60) {
        Start-Sleep 1
        $now = Get-CimInstance Win32_Process -Filter "Name='LanceRemote.exe'"
        $watcher = $now | Where-Object CommandLine -Like '*--service*'
        $child = @($now | Where-Object CommandLine -Like '*--host*')
        if ($watcher -and $child.Count -eq 1 -and $child[0].ParentProcessId -eq $watcher.ProcessId) { break }
    }
    Check ($i -lt 60 -and (Page).StatusCode -eq 403) "comes back $i s after $part crashed"
}

# A viewer that disappears with a key down: Ctrl would change everything that is typed next.
$urls = & (Join-Path $dir 'lance-remote.com') direct on | Out-String
Check ($urls -match 'http://(?!127\.)[\d.]+:7444/t/\w+') 'Direct mode opens on request'
$url = $Matches[0]
$keys = Add-Type -Name Keys -Namespace Test -PassThru -MemberDefinition '[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);'
function CtrlDown { $keys::GetAsyncKeyState(0xA2) -lt 0 }
python -B "$PSScriptRoot/../linux/vm/observe.py" $url --kill-held
Check (CtrlDown) 'the key of the viewer is down'
$since = Get-Date
while ((CtrlDown) -and ((Get-Date) - $since).TotalSeconds -lt 40) { Start-Sleep -Milliseconds 100 }
$held = [int]((Get-Date) - $since).TotalSeconds
Check ($held -lt 6) "the key is let go when its viewer is gone: after $held s"

# A phone that keeps losing its network: each killed browser leaves a viewer behind that is gone.
python -B "$PSScriptRoot/../linux/vm/observe.py" $url 14 --vanish
Check ($LASTEXITCODE -eq 0) 'fourteen lost connections in a row leave a place for the next one'
& (Join-Path $dir 'lance-remote.com') direct off | Out-Null
Check (-not (Get-NetTCPConnection -State Listen -LocalPort 7444 -ErrorAction SilentlyContinue)) 'the Direct port is closed again'

# The upstream setup does not know this build: it registers its own service, on the same port.
Stop-Service 'Lance Remote'
New-Service TailRemote -BinaryPathName "`"$exe`" /c exit" -StartupType Manual | Out-Null
$said = & (Join-Path $dir 'lance-remote.com') start 2>&1 | Out-String
Check ($LASTEXITCODE -ne 0 -and $said -match 'TailRemote or another build') "a later upstream setup is reported at start: $($said.Trim() -replace '\s+', ' ')"
Remove-Service TailRemote
Start-Service 'Lance Remote'

Check ((RunSetup '/S', '--uninstall') -eq 0) 'uninstalls'
Start-Sleep 3
Check (-not (Get-Service 'Lance Remote' -ErrorAction SilentlyContinue)) 'the service is gone'
Check (-not (Test-Path (Join-Path $dir 'LanceRemote.exe'))) 'the program is gone'

# Everybody may make this folder before the first installation: another account's must decide nothing.
if (Test-Path $data) { Remove-Item $data -Recurse -Force }
New-Item -ItemType Directory $data | Out-Null
'{"planted":true}' | Set-Content (Join-Path $data 'settings.json')
icacls $data /grant 'Everyone:(OI)(CI)F' /T /Q | Out-Null
icacls $data /setowner 'NT AUTHORITY\NETWORK SERVICE' /T /Q | Out-Null
Check ((RunSetup '/S') -eq 0) 'setup installs over a folder of another account'
Start-Sleep 3
$acl = Get-Acl $data
Check (@(Get-ChildItem $env:ProgramData -Filter 'TailRemote.untrusted-*' -Directory).Count -eq 1) 'that folder is put aside'
Check ("$($acl.Owner)" -match 'Administrators|SYSTEM' -and -not ($acl.Access | Where-Object { "$($_.IdentityReference)" -match 'Everyone|NETWORK SERVICE' })) "the new one is private: $($acl.Owner)"
$text = Get-Content (Join-Path $data 'settings.json') -Raw -ErrorAction SilentlyContinue
Check ($text -notmatch 'planted') 'its settings are not taken over'
Check ((RunSetup '/S', '--uninstall') -eq 0) 'uninstalls again'
exit 0 # not the code of the refused start above
