param([switch]$Elevated)
$ErrorActionPreference = 'Stop'
$name = 'BlockChangshaLAN4175'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$admin = ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    if ($Elevated) { throw 'Windows 未授予管理员权限，防火墙规则尚未添加。' }
    $childArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-Elevated')
    $process = Start-Process -FilePath 'powershell.exe' -ArgumentList $childArgs -Verb RunAs -WindowStyle Hidden -Wait -PassThru
    exit $process.ExitCode
}
$health = Invoke-RestMethod -Uri 'http://127.0.0.1:4175/__game_health' -TimeoutSec 3
$expectedRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\dist')).TrimEnd('\')
if ($health.application -ne 'block-changsha-server' -or $health.mode -ne 'lan' -or $health.root.TrimEnd('\') -ne $expectedRoot) { throw '请先运行本目录的启动局域网.cmd，再允许访问。' }
$nodeProgram = (Get-Process -Id $health.pid -ErrorAction Stop).Path
if (-not $nodeProgram -or [IO.Path]::GetFileName($nodeProgram) -ne 'node.exe') { throw '当前局域网服务的程序身份无法确认，未添加规则。' }
$existing = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
if ($existing) {
    $port = $existing | Get-NetFirewallPortFilter
    $address = $existing | Get-NetFirewallAddressFilter
    $program = $existing | Get-NetFirewallApplicationFilter
    if ($existing.Direction -ne 'Inbound' -or $existing.Action -ne 'Allow' -or $existing.Profile -ne 'Private' -or $port.LocalPort -ne '4175' -or $port.Protocol -ne 'TCP' -or $address.RemoteAddress -ne 'LocalSubnet' -or $program.Program -ne $nodeProgram) { throw '同名规则配置不同，请检查，脚本未修改现有规则。' }
    Enable-NetFirewallRule -Name $name
} else {
    New-NetFirewallRule -Name $name -DisplayName '方块长沙局域网 TCP 4175' -Direction Inbound -Action Allow -Enabled True -Profile Private -Protocol TCP -LocalPort 4175 -RemoteAddress LocalSubnet -Program $nodeProgram | Out-Null
}
$existing = Get-NetFirewallRule -Name $name
$receipt = @{ checkedAt = (Get-Date).ToUniversalTime().ToString('o'); name = $existing.Name; enabled = [string]$existing.Enabled; profile = [string]$existing.Profile; direction = [string]$existing.Direction; action = [string]$existing.Action; program = $nodeProgram; localPort = 4175; remoteAddress = 'LocalSubnet' }
$receiptPath = Join-Path $PSScriptRoot '..\build\lan-firewall.json'
New-Item -ItemType Directory -Path (Split-Path $receiptPath) -Force | Out-Null
$receipt | ConvertTo-Json | Set-Content -LiteralPath $receiptPath -Encoding UTF8
Write-Output '已允许专用网络内本地子网访问方块长沙 TCP 4175。'
