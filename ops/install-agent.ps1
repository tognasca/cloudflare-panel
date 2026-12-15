[CmdletBinding()]
param(
    [string]$ConfigPath = (Join-Path $PSScriptRoot 'agent.json'),
    [string]$NodePath = (Get-Command node.exe -ErrorAction Stop).Source,
    [string]$TaskName = 'Cloudflare Panel Agent'
)

$ErrorActionPreference = 'Stop'
$resolvedConfig = (Resolve-Path -LiteralPath $ConfigPath).ProviderPath
$scriptPath = Join-Path $PSScriptRoot 'agent.mjs'
$workingDirectory = Split-Path -Parent $PSScriptRoot
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

# Interactive uses the operator's Docker Desktop context and does not store a password.
$action = New-ScheduledTaskAction -Execute $NodePath -Argument ('"{0}" "{1}"' -f $scriptPath, $resolvedConfig) -WorkingDirectory $workingDirectory
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings
