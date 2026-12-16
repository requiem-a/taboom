$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This helper supports Windows only.' }
$installDirectory = Join-Path $env:LOCALAPPDATA 'Tabloom\helper'
$manifestPath = Join-Path $installDirectory 'com.tabloom.launcher.json'
foreach ($view in @([Microsoft.Win32.RegistryView]::Registry32, [Microsoft.Win32.RegistryView]::Registry64)) {
    $root = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser, $view)
    try {
        foreach ($browser in @('Google\Chrome', 'Microsoft\Edge')) {
            $keyPath = "Software\$browser\NativeMessagingHosts\com.tabloom.launcher"
            $key = $root.OpenSubKey($keyPath)
            $matches = $false
            if ($null -ne $key) {
                try { $matches = [string]::Equals([string]$key.GetValue(''), $manifestPath, [StringComparison]::OrdinalIgnoreCase) }
                finally { $key.Dispose() }
            }
            if ($matches) { $root.DeleteSubKey($keyPath, $false) }
        }
    } finally { $root.Dispose() }
}
foreach ($name in @('host.mjs', 'launcher.cmd', 'com.tabloom.launcher.json')) {
    $file = Join-Path $installDirectory $name
    if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file -Force }
}
if ((Test-Path -LiteralPath $installDirectory -PathType Container) -and -not (Get-ChildItem -LiteralPath $installDirectory -Force | Select-Object -First 1)) {
    Remove-Item -LiteralPath $installDirectory
}
Write-Host 'TabOOM helper uninstalled. Browser profiles and saved archives were not changed.'
