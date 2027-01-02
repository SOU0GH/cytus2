# Shared by bootstrap and Python. Only compare user-configured HTTP proxies.
param([string]$Site)
$routesByHost = @{}
$originalBypass = $env:NO_PROXY
$proxyList = @()
if ($env:CYTUS2_PROXY_MODE -eq 'auto') {
    $settings = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
    $system = if ($settings.ProxyEnable) {
        foreach ($entry in ($settings.ProxyServer -split ';')) {
            if ($entry -notmatch '=' -or $entry -match '^https=') { $entry -replace '^https=', '' }
        }
    }
    $proxyList = @(@($env:HTTPS_PROXY, $env:HTTP_PROXY, $env:ALL_PROXY) + @($system) +
        @($env:CYTUS2_PROXIES -split ';') | ForEach-Object {
            if ($_ -and $_.Trim() -match '^(?:http://)?([a-z0-9._-]+|\[[a-f0-9:]+\]):(\d{1,5})/?$' -and [int]$Matches[2] -gt 0 -and [int]$Matches[2] -le 65535) {
                "http://$($Matches[1]):$($Matches[2])"
            }
        } | Select-Object -Unique -First 6)
}

function Get-DownloadRoutes([string]$Server) {
    if (!$proxyList.Count -or $Server -notmatch '^[a-z0-9.-]+$') { return 'DIRECT' }
    if ($routesByHost.ContainsKey($Server)) { return $routesByHost[$Server] }
    $routes = @('DIRECT') + $proxyList
    $options = @('-q', '--parallel')
    for ($i=0; $i -lt $routes.Count; $i++) {
        if ($i) { $options += @('--next','--proxy',$routes[$i]) }
        else { $options += @('--noproxy','*') }
        # Never send a private URL, cookies or signed parameters in the probe.
        $options += @('-s','--connect-timeout','3','--max-time','5','--max-filesize','131072',
                      '-o','NUL','-w',"$i=%{http_code}:%{time_total}\n","https://$Server/robots.txt")
    }
    $times = @{}
    foreach ($line in @(curl.exe @options)) {
        if ($line -match '^(\d+)=([234])\d\d:([\d.]+)$') {
            $times[$routes[[int]$Matches[1]]] = [double]$Matches[3] + 6 * [int]($Matches[2] -eq '4')
        }
    }
    $routesByHost[$Server] = @($routes | Sort-Object { if ($times.ContainsKey($_)) { $times[$_] } else { 999 } })
    return $routesByHost[$Server]
}

function Set-DownloadRoute([string]$Route) {
    $env:ALL_PROXY = $null
    $env:HTTP_PROXY = $env:HTTPS_PROXY = $null
    $env:NO_PROXY = '*'
    if ($Route -ne 'DIRECT') {
        $env:NO_PROXY = $originalBypass
        $env:HTTP_PROXY = $env:HTTPS_PROXY = $Route
    }
}

if ($Site) { Get-DownloadRoutes $Site }
