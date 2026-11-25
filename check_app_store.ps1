$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut('C:\Users\momos\Desktop\MOMO App Store.lnk')
Write-Host "Target: $($sc.TargetPath)"
Write-Host "Args: $($sc.Arguments)"
Write-Host "IconLocation: $($sc.IconLocation)"
