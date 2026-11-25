$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$vbsPath = Join-Path $scriptDir "Run_MOMO1.vbs"
$newIconPath = Join-Path $scriptDir "momo_app.ico"
$srcIcon = Join-Path $scriptDir "icon.ico"

# 1. Copy to new distinct file name so Windows Explorer cache is bypassed
Copy-Item $srcIcon $newIconPath -Force

$wshShell = New-Object -ComObject WScript.Shell

# 2. Update Desktop Shortcuts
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
        $shortcut.TargetPath = "wscript.exe"
        $shortcut.Arguments = "`"$vbsPath`""
        $shortcut.WorkingDirectory = $scriptDir
        $shortcut.IconLocation = "$newIconPath, 0"
        $shortcut.Description = "MOMO 1 - Local AI Desktop by Mohamed Shaaban"
        $shortcut.Save()
        Write-Host "✅ تم تحديث اختصار سطح المكتب بنجاح في: $desktopLnk"
    }
}

# 3. Update Start Menu Shortcut
$programsFolder = [Environment]::GetFolderPath("Programs")
$startMenuLnk = Join-Path $programsFolder "MOMO 1.lnk"
if (Test-Path $startMenuLnk) {
    Remove-Item $startMenuLnk -Force -ErrorAction SilentlyContinue
}
$shortcut2 = $wshShell.CreateShortcut($startMenuLnk)
$shortcut2.TargetPath = "wscript.exe"
$shortcut2.Arguments = "`"$vbsPath`""
$shortcut2.WorkingDirectory = $scriptDir
$shortcut2.IconLocation = "$newIconPath, 0"
$shortcut2.Description = "MOMO 1 - Local AI Desktop by Mohamed Shaaban"
$shortcut2.Save()
Write-Host "✅ تم تحديث اختصار قائمة ابدأ في: $startMenuLnk"

# 4. Update Project Directory Shortcut
$projLnk = Join-Path $scriptDir "MOMO 1.lnk"
if (Test-Path $projLnk) {
    Remove-Item $projLnk -Force -ErrorAction SilentlyContinue
}
$shortcut3 = $wshShell.CreateShortcut($projLnk)
$shortcut3.TargetPath = "wscript.exe"
$shortcut3.Arguments = "`"$vbsPath`""
$shortcut3.WorkingDirectory = $scriptDir
$shortcut3.IconLocation = "$newIconPath, 0"
$shortcut3.Description = "MOMO 1 - Local AI Desktop by Mohamed Shaaban"
$shortcut3.Save()
Write-Host "✅ تم تحديث اختصار مجلد المشروع في: $projLnk"

# 5. Flush and Notify Windows Shell (SHCNE_ASSOCCHANGED = 0x08000000)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class ShellRefresh {
    [DllImport("shell32.dll")]
    public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@

[ShellRefresh]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
Write-Host "✅ تم إرسال إشعار التحديث الفوري لواجهة Windows Explorer"
