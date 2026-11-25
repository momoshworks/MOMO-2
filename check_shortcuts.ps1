$wsh = New-Object -ComObject WScript.Shell

$paths = @(
    'C:\Users\momos\OneDrive\Desktop\MOMO 1.lnk',
    'C:\Users\momos\Desktop\MOMO 1.lnk'
)

foreach ($p in $paths) {
    if (Test-Path $p) {
        $sc = $wsh.CreateShortcut($p)
        Write-Host "File: $p"
        Write-Host "  Target: $($sc.TargetPath)"
        Write-Host "  Args: $($sc.Arguments)"
        Write-Host "  IconLocation: $($sc.IconLocation)"
        Write-Host "  Hotkey: $($sc.Hotkey)"
    } else {
        Write-Host "File NOT found: $p"
    }
}
