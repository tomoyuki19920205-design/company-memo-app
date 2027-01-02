param([ValidateSet('status','install','uninstall')][string]$Operation='status')
$ErrorActionPreference='Stop'
$name='CompanyViewer-IR-Bulk-v1'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../ir-bulk')).Path
$cli=Join-Path $root 'runtime/launch.ps1'
$exe='C:\Program Files\PowerShell\7\pwsh.exe'
$me=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$arguments='-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File "'+$cli+'" run --mode scheduled --network on --seconds 180 --count 30 --mib 110'
function Get-CollectorTask {
 $existing=Get-ScheduledTask -TaskPath '\' -TaskName $name -ErrorAction SilentlyContinue
 if ($existing -and ($existing.Actions.Count -ne 1 -or $existing.Actions.Execute -ne $exe -or $existing.Actions.Arguments -ne $arguments -or $existing.Actions.WorkingDirectory -ne $root)) {throw 'Different task with this name. No change.'}
 return $existing
}
$task=Get-CollectorTask
if($Operation -eq 'install' -and -not $task){
 foreach($f in @($cli,$exe,(Join-Path $root 'catalog.sqlite'),(Join-Path $root 'runtime/main.mjs'),'C:\Program Files\nodejs\node.exe')){
   if(-not (Test-Path -LiteralPath $f -PathType Leaf)){throw 'Incomplete installation'}
 }
 $action=New-ScheduledTaskAction -Execute $exe -Argument $arguments -WorkingDirectory $root
 $start=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 10)
 $login=New-ScheduledTaskTrigger -AtLogOn -User $me
 $principal=New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
 $settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 6)
 Register-ScheduledTask -TaskName $name -TaskPath '\' -Description 'Company Viewer personal IR collector. Local Node, public issuer sites only, no AI or production writes.' -Principal $principal -Settings $settings -Action $action -Trigger @($start,$login) | Out-Null
 $task=Get-CollectorTask
}
if($task -and $Operation -eq 'uninstall'){
 if($task.State -eq 'Running'){throw 'Pause only this collector and wait until idle.'}
 Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false
 $task=Get-CollectorTask
}
if(-not $task){Write-Output 'not installed';exit 0}
$info=$task | Get-ScheduledTaskInfo
[ordered]@{Name=$name;State=[string]$task.State;User=$task.Principal.UserId;Logon=[string]$task.Principal.LogonType;RunLevel=[string]$task.Principal.RunLevel;Interval=$task.Triggers.Repetition.Interval;Last=$info.LastRunTime;Result=$info.LastTaskResult;Next=$info.NextRunTime;Action=$task.Actions.Arguments} | ConvertTo-Json
