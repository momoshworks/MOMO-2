$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut('C:\Users\momos\OneDrive\Desktop\MOMO 1.lnk')
Write-Host "Target: $($sc.TargetPath)"
Write-Host "Args: $($sc.Arguments)"
Write-Host "IconLocation: $($sc.IconLocation)"
