' ============================================================
'  ClassDash 静默启动器（不弹控制台窗口）
'  双击本文件即可：托盘常驻，不显示主窗口
' ============================================================
Option Explicit

Dim sh, fso, base, exe
Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

base = fso.GetParentFolderName(WScript.ScriptFullName)
exe  = base & "\node_modules\electron\dist\electron.exe"

If Not fso.FileExists(exe) Then
  MsgBox "未找到 Electron 运行时。" & vbCrLf & vbCrLf & _
         "请先在本目录打开命令行执行：" & vbCrLf & "    npm install", _
         16, "ClassDash"
  WScript.Quit 1
End If

' 某些环境会设置 ELECTRON_RUN_AS_NODE，会让 Electron 退化成纯 Node，这里清掉
On Error Resume Next
sh.Environment("PROCESS")("ELECTRON_RUN_AS_NODE") = ""
On Error GoTo 0

sh.CurrentDirectory = base
sh.Run """" & exe & """ """ & base & """", 0, False
