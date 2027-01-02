param([Parameter(ValueFromRemainingArguments=$true)][string[]]$Arguments)
$ErrorActionPreference="Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath (Join-Path $root 'catalog.sqlite'))) { throw 'Initialize inventory before registration' }
$start=[System.Diagnostics.ProcessStartInfo]::new()
$start.FileName='C:\Program Files\nodejs\node.exe'
$start.WorkingDirectory=$root
$start.UseShellExecute=$false
$start.CreateNoWindow=$true
$start.RedirectStandardOutput=$true
$start.RedirectStandardError=$true
$start.StandardOutputEncoding=[Text.Encoding]::UTF8
$start.WindowStyle=[System.Diagnostics.ProcessWindowStyle]::Hidden
$start.Environment.Clear()
foreach($key in @('SystemRoot','USERPROFILE','TEMP','TMP','WINDIR')){$start.Environment[$key]=[System.Environment]::GetEnvironmentVariable($key)}
$start.Environment['PATH']='C:\Windows\System32'
$start.ArgumentList.Add('--max-old-space-size=640')
$start.ArgumentList.Add('--disable-warning=ExperimentalWarning')
$version='main.mjs'
$pointer=Join-Path $PSScriptRoot 'active.txt'
if((Test-Path -LiteralPath $pointer) -and -not (Test-Path -LiteralPath (Join-Path $root 'disable-upgrade'))){
 $v=(Get-Content -LiteralPath $pointer -Raw).Trim()
 if($v -match '^ir-\d{13}\.mjs$' -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot $v))){$version=$v}
}
$start.ArgumentList.Add("runtime/$version")
foreach($value in $Arguments){$start.ArgumentList.Add($value)}
$proc=[System.Diagnostics.Process]::Start($start)
$out=$proc.StandardOutput.ReadToEndAsync()
$err=$proc.StandardError.ReadToEndAsync()
$proc.PriorityClass=[System.Diagnostics.ProcessPriorityClass]::BelowNormal
$proc.WaitForExit()
Write-Output $out.Result
if($proc.ExitCode -ne 0){Write-Output $err.Result}
exit $proc.ExitCode
