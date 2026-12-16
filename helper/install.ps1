$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This helper supports Windows only.' }
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$nodeMajor = [int]((& $nodePath -p 'process.versions.node.split(".")[0]') | Select-Object -Last 1)
if ($nodeMajor -lt 20) { throw 'Node.js 20 or newer is required.' }
$installDirectory = Join-Path $env:LOCALAPPDATA 'Tabloom\helper'
if ($nodePath -match '[%\r\n"]' -or $installDirectory -match '[%\r\n"]') {
    throw 'The Node.js and installation paths cannot contain percent signs, quotes or line breaks.'
}
$sourceHost = Join-Path $PSScriptRoot 'host.mjs'
if (-not (Test-Path -LiteralPath $sourceHost -PathType Leaf)) { throw 'host.mjs is missing.' }
New-Item -ItemType Directory -Path $installDirectory -Force | Out-Null
$destinationHost = Join-Path $installDirectory 'host.mjs'
if ([IO.Path]::GetFullPath($sourceHost) -ne [IO.Path]::GetFullPath($destinationHost)) {
    Copy-Item -LiteralPath $sourceHost -Destination $destinationHost -Force
}
$launcher = Join-Path $installDirectory 'launcher.cmd'
$launcherLines = @('@echo off', 'setlocal DisableDelayedExpansion', ('"{0}" --no-warnings "%~dp0host.mjs" %*' -f $nodePath))
[IO.File]::WriteAllLines($launcher, $launcherLines, [Text.Encoding]::Default)
$manifestPath = Join-Path $installDirectory 'com.tabloom.launcher.json'
$manifest = [ordered]@{
    name = 'com.tabloom.launcher'
    description = 'Open the TabOOM dashboard in a specified existing browser profile'
    path = $launcher
    type = 'stdio'
    allowed_origins = @('chrome-extension://idmhanbmflcepmihpaclmdiaekddehhm/')
}
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 3), (New-Object Text.UTF8Encoding($false)))
foreach ($view in @([Microsoft.Win32.RegistryView]::Registry32, [Microsoft.Win32.RegistryView]::Registry64)) {
    $root = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser, $view)
    try {
        foreach ($browser in @('Google\Chrome', 'Microsoft\Edge')) {
            $key = $root.CreateSubKey("Software\$browser\NativeMessagingHosts\com.tabloom.launcher")
            try { $key.SetValue('', $manifestPath, [Microsoft.Win32.RegistryValueKind]::String) }
            finally { $key.Dispose() }
        }
    } finally { $root.Dispose() }
}
Write-Host 'TabOOM helper installed for this Windows user. No administrator access is required.'
Write-Host 'Open TabOOM settings to enable the optional helper. Browser profiles and saved archives were not changed.'
