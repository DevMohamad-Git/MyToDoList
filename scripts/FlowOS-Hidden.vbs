Option Explicit
Dim fso, scriptDir, launcherPs1, shell, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
launcherPs1 = fso.BuildPath(scriptDir, "FlowOS-Launcher.ps1")
Set shell = CreateObject("WScript.Shell")
cmd = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & launcherPs1 & """ -ServerOnly -NoGui"
shell.Run cmd, 0, False
