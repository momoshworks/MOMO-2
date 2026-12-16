Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
appExe = baseDir & "\momo2.exe"
shell.CurrentDirectory = baseDir
shell.Run """" & appExe & """", 1, False
