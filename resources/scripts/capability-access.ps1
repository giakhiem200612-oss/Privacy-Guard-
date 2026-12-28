# Đọc trạng thái truy cập camera/micro hiện tại từ Windows CapabilityAccessManager.
# Chỉ đọc registry HKCU, không can thiệp ứng dụng nào.
# Output: JSON array [{ device, id, displayName, path, packaged, start, stop }]
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Convert-FileTimeValue($value) {
  if ($null -eq $value) { return [int64]0 }
  if ($value -is [byte[]]) {
    if ($value.Length -ge 8) { return [BitConverter]::ToInt64($value, 0) }
    return [int64]0
  }
  try { return [int64]$value } catch { return [int64]0 }
}

function Test-ActiveEntry($props) {
  if ($null -eq $props) { return $false }
  $startProp = $props.PSObject.Properties['LastUsedTimeStart']
  $stopProp = $props.PSObject.Properties['LastUsedTimeStop']
  if ($null -eq $startProp) { return $false }
  $start = Convert-FileTimeValue $startProp.Value
  $stop = if ($null -ne $stopProp) { Convert-FileTimeValue $stopProp.Value } else { [int64]0 }
  return ($start -gt 0 -and $stop -eq 0)
}

function Get-CapabilityEntries([string]$device, [string]$kind) {
  $entries = @()
  $base = "HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\$kind"
  if (-not (Test-Path -LiteralPath $base)) { return @() }

  # Ứng dụng đóng gói (MSIX/UWP): key con trực tiếp, trừ NonPackaged.
  foreach ($key in (Get-ChildItem -LiteralPath $base -ErrorAction SilentlyContinue)) {
    if ($key.PSChildName -eq 'NonPackaged') { continue }
    $props = Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction SilentlyContinue
    if (Test-ActiveEntry $props) {
      $entries += [PSCustomObject]@{
        device      = $device
        id          = [string]$key.PSChildName
        displayName = [string]$key.PSChildName
        path        = $null
        packaged    = $true
        start       = (Convert-FileTimeValue $props.PSObject.Properties['LastUsedTimeStart'].Value)
        stop        = [int64]0
      }
    }
  }

  # Ứng dụng desktop thường (NonPackaged): tên key là đường dẫn với '#' thay cho '\'.
  $nonPackaged = Join-Path $base 'NonPackaged'
  if (Test-Path -LiteralPath $nonPackaged) {
    foreach ($key in (Get-ChildItem -LiteralPath $nonPackaged -ErrorAction SilentlyContinue)) {
      $props = Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction SilentlyContinue
      if (Test-ActiveEntry $props) {
        $decoded = ([string]$key.PSChildName) -replace '#', '\'
        $leaf = Split-Path -Leaf $decoded
        if ([string]::IsNullOrWhiteSpace($leaf)) { $leaf = $decoded }
        $entries += [PSCustomObject]@{
          device      = $device
          id          = $leaf
          displayName = $leaf
          path        = $decoded
          packaged    = $false
          start       = (Convert-FileTimeValue $props.PSObject.Properties['LastUsedTimeStart'].Value)
          stop        = [int64]0
        }
      }
    }
  }
  return $entries
}

$all = @()
$all += Get-CapabilityEntries 'camera' 'webcam'
$all += Get-CapabilityEntries 'microphone' 'microphone'
if ($all.Count -eq 0) {
  Write-Output '[]'
} else {
  ConvertTo-Json -InputObject $all -Compress -Depth 4
}
