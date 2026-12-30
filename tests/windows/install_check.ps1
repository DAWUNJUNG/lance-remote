#requires -Version 7.0
# Installs the packaged setup.exe on a disposable CI machine: it must leave another TailRemote build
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
Check (-not (Test-Path "$env:ProgramFiles\TailRemote*")) 'nothing was installed'
Remove-Service TailRemote

Check ((RunSetup '/S', '--remote-unlock') -eq 0) 'setup installs'
$dir = (Get-ItemProperty 'HKLM:\Software\TailRemote DAWUNJUNG').InstallLocation
$service = Get-CimInstance Win32_Service -Filter "Name='TailRemote'"
Check ($service.StartMode -eq 'Auto' -and $service.State -eq 'Running') 'the service runs and starts with Windows'
$page = Page
Check ($page.StatusCode -eq 403) "a local request without the key is refused: $($page.StatusCode)"
Check ("$($page.Headers['X-Frame-Options'])" -eq 'SAMEORIGIN') 'pages may be framed by the same origin only'
$version = (Get-Item (Join-Path $dir 'TailRemote.exe')).VersionInfo.ProductVersion
Check ($version -eq $env:VERSION) "installed version: $version"
Check (-not (Get-NetTCPConnection -State Listen -LocalPort 7444 -ErrorAction SilentlyContinue)) 'the Direct port stays closed'
& (Join-Path $dir 'tailremote.com') status
Check ($LASTEXITCODE -eq 0) 'the host answers its own command line'
Restart-Service TailRemote
Check ((Page).StatusCode -eq 403) 'answers again after a service restart'

# A phone that keeps losing its network: each killed browser leaves a viewer behind that is gone.
$urls = & (Join-Path $dir 'tailremote.com') direct on | Out-String
Check ($urls -match 'http://(?!127\.)[\d.]+:7444/t/\w+') 'Direct mode opens on request'
python -B "$PSScriptRoot/../linux/vm/observe.py" $Matches[0] 14 --vanish
Check ($LASTEXITCODE -eq 0) 'fourteen lost connections in a row leave a place for the next one'
& (Join-Path $dir 'tailremote.com') direct off | Out-Null
Check (-not (Get-NetTCPConnection -State Listen -LocalPort 7444 -ErrorAction SilentlyContinue)) 'the Direct port is closed again'

# The upstream setup does not know this build: it registers its own folder and takes the service.
$ours = (Get-CimInstance Win32_Service -Filter "Name='TailRemote'").PathName
Stop-Service TailRemote
& sc.exe config TailRemote binPath= "`"$exe`" /c exit" | Out-Null
$said = & (Join-Path $dir 'tailremote.com') start 2>&1 | Out-String
Check ($LASTEXITCODE -ne 0 -and $said -match 'Another TailRemote build') "a later upstream setup is reported at start: $($said.Trim() -replace '\s+', ' ')"
& sc.exe config TailRemote binPath= $ours | Out-Null
Start-Service TailRemote

Check ((RunSetup '/S', '--uninstall') -eq 0) 'uninstalls'
Start-Sleep 3
Check (-not (Get-Service TailRemote -ErrorAction SilentlyContinue)) 'the service is gone'
Check (-not (Test-Path (Join-Path $dir 'TailRemote.exe'))) 'the program is gone'
