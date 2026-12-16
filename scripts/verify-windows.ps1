# Verify one installer or a complete extracted Windows x64 package.
param(
  [Parameter(Mandatory)][string]$Path,
  [string]$Publisher = "Monstar Lab Pte Ltd"
)
$ErrorActionPreference = "Stop"

function Assert-Publisher([string]$File, [string]$Expected) {
  $sig = Get-AuthenticodeSignature -LiteralPath $File
  if ($sig.Status -ne "Valid" -or !$sig.TimeStamperCertificate -or
      $sig.SignerCertificate.GetNameInfo("SimpleName", $false) -ne $Expected) {
    throw "Expected a timestamped signature from $Expected on $File. $($sig.StatusMessage)"
  }
  Write-Host "Verified $File and timestamp from $($sig.TimeStamperCertificate.Subject)"
}

$item = Get-Item -LiteralPath $Path -Force
if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
  throw "Unexpected link at $Path"
}
if (!$item.PSIsContainer) {
  Assert-Publisher $item.FullName $Publisher
  return
}

$root = $item.FullName
$required = @{}
foreach ($name in @(
  'Opensky.exe',
  'dxcompiler.dll',
  'd3dcompiler_47.dll',
  'ffmpeg.dll',
  'Opensky_wer.dll',
  'vk_swiftshader.dll',
  'vulkan-1.dll',
  'resources\app.asar.unpacked\node_modules\@koromix\koffi-win32-x64\win32_x64\koffi.node'
)) {
  $required[(Join-Path $root $name)] = $true
}

# Only the top-level copy of this DLL ships signed by Microsoft.
$compiler = Join-Path $root 'd3dcompiler_47.dll'
foreach ($file in Get-ChildItem -LiteralPath $root -Recurse -Force) {
  if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "Unexpected link at $($file.FullName)"
  }
  if ($file.PSIsContainer -or $file.Extension -notin '.exe', '.dll', '.node') { continue }
  if ($file.FullName -eq $compiler) {
    Assert-Publisher $file.FullName "Microsoft Corporation"
  } else {
    Assert-Publisher $file.FullName $Publisher
  }
  $required.Remove($file.FullName)
}
if ($required.Count) { throw "Missing Windows components $($required.Keys -join ', ')" }
