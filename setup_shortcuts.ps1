$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$exePath = Join-Path $scriptDir "MOMO 1.exe"
$iconPath = Join-Path $scriptDir "icon.ico"
if (-not (Test-Path $iconPath)) {
    $iconPath = Join-Path $scriptDir "momo_app.ico"
}

$wshShell = New-Object -ComObject WScript.Shell

# 1. Desktop Shortcuts
$desktopFolders = @(
    [Environment]::GetFolderPath("Desktop"),
    "C:\Users\momos\Desktop",
    "C:\Users\momos\OneDrive\Desktop"
) | Select-Object -Unique

foreach ($folder in $desktopFolders) {
    if (Test-Path $folder) {
        $desktopLnk = Join-Path $folder "MOMO 1.lnk"
        if (Test-Path $desktopLnk) {
            Remove-Item $desktopLnk -Force -ErrorAction SilentlyContinue
        }
        $shortcut = $wshShell.CreateShortcut($desktopLnk)
        $shortcut.TargetPath = $exePath
        $shortcut.WorkingDirectory = $scriptDir
        $shortcut.IconLocation = "$iconPath, 0"
        $shortcut.Description = "MOMO 1 - Native AI Desktop Application by Mohamed Shaaban"
        $shortcut.Save()
        Write-Host "✅ تم تحديث اختصار سطح المكتب إلى التطبيق المباشر: $desktopLnk"
    }
}

# 2. Local Project Folder Shortcut
$projectLnk = Join-Path $scriptDir "MOMO 1.lnk"
if (Test-Path $projectLnk) {
    Remove-Item $projectLnk -Force -ErrorAction SilentlyContinue
}
$shortcutProj = $wshShell.CreateShortcut($projectLnk)
$shortcutProj.TargetPath = $exePath
$shortcutProj.WorkingDirectory = $scriptDir
$shortcutProj.IconLocation = "$iconPath, 0"
$shortcutProj.Description = "MOMO 1 - Native AI Desktop Application by Mohamed Shaaban"
$shortcutProj.Save()
Write-Host "✅ تم تحديث اختصار مجلد المشروع: $projectLnk"

# 3. Start Menu Programs Shortcut
$programsFolder = [Environment]::GetFolderPath("Programs")
$startMenuLnk = Join-Path $programsFolder "MOMO 1.lnk"
if (Test-Path $startMenuLnk) {
    Remove-Item $startMenuLnk -Force -ErrorAction SilentlyContinue
}
$shortcut2 = $wshShell.CreateShortcut($startMenuLnk)
$shortcut2.TargetPath = $exePath
$shortcut2.WorkingDirectory = $scriptDir
$shortcut2.IconLocation = "$iconPath, 0"
$shortcut2.Description = "MOMO 1 - Native AI Desktop Application by Mohamed Shaaban"
$shortcut2.Save()
Write-Host "✅ تم تحديث اختصار قائمة ابدأ: $startMenuLnk"

# 4. Refresh Windows Shell Icon Cache
try {
    ie4uinit.exe -show 2>$null
} catch {}
