# Liệt kê tiến trình đang chạy (PID, tên file, đường dẫn nếu đọc được).
# Không yêu cầu quyền admin, không can thiệp vào tiến trình.
# Output: JSON array [{ "pid": 123, "name": "chrome.exe", "path": "C:\\...\\chrome.exe" }]
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$result = @()
foreach ($p in Get-Process) {
  if ($p.Id -le 4) { continue }
  $path = $null
  try { $path = $p.Path } catch { $path = $null }
  $result += [PSCustomObject]@{
    pid  = [int]$p.Id
    name = ($p.ProcessName + '.exe')
    path = $path
  }
}
if ($result.Count -eq 0) {
  Write-Output '[]'
} else {
  ConvertTo-Json -InputObject $result -Compress -Depth 3
}
