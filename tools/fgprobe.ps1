$ErrorActionPreference = "SilentlyContinue"
# 常驻前台窗口探针：每 700ms 输出一行 "进程名|窗口类名"（变化时才输出）
Add-Type -Namespace CDW -Name U -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Auto)] public static extern int GetClassName(System.IntPtr h, System.Text.StringBuilder s, int n);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
'@

$sb = New-Object System.Text.StringBuilder 256
$last = ""
Write-Output "READY||"

while ($true) {
  $h = [CDW.U]::GetForegroundWindow()
  $pid2 = [uint32]0
  [void][CDW.U]::GetWindowThreadProcessId($h, [ref]$pid2)
  [void]$sb.Clear()
  [void][CDW.U]::GetClassName($h, $sb, 256)
  $cls = $sb.ToString()
  $name = ""
  if ($pid2 -ne 0) {
    try { $name = [System.Diagnostics.Process]::GetProcessById([int]$pid2).ProcessName } catch { $name = "" }
  }
  # 前台句柄指向的窗口已经隐藏（例如看板刚收起）→ 等同于桌面上没有窗口
  if ($h -eq [System.IntPtr]::Zero -or -not [CDW.U]::IsWindowVisible($h)) {
    $name = "-"; $cls = "hidden"
  }
  $line = "$name|$cls"
  if ($line -ne $last) { Write-Output $line; $last = $line }
  Start-Sleep -Milliseconds 700
}
