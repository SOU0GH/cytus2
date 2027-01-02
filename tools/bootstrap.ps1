# Windows PowerShell 5.1. Use the system curl before Python is available.
param([string]$Name, [string]$Url, [string]$Digest, [string]$ResultFile, [switch]$ToolsOnly, [string]$Prompt)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
# Keep non-ASCII prompts out of cmd.exe's batch parser.
if ($Prompt -eq 'Proxy') {
    Write-Host '是否允许本次安装使用已配置的 HTTP 代理？不会修改系统设置。'
    Write-Host '1. 自动比较直连与代理的响应速度'
    Write-Host '2. 仅直连'
    do {
        $answer = Read-Host '请选择 1 或 2'
        if ($null -eq $answer) { exit 1 }
    } until ($answer -in '1','2')
    if ($answer -eq '1') { exit 10 }
    exit 11
}
if ($Prompt -eq 'Failed') {
    Write-Host '启动未完成。请查看上方信息，处理后重试。'
    exit 1
}
if ($ResultFile) { Write-Host '正在检测本机 Python 环境……' }
$root = Split-Path $PSScriptRoot -Parent
$kit = Join-Path $root '.local\oneclick'
[IO.Directory]::CreateDirectory($kit) | Out-Null
Set-Location -LiteralPath $root
. (Join-Path $PSScriptRoot 'download_routes.ps1')
$workers = 4
if ($env:CYTUS2_THREADS -match '^[1-8]$') { $workers = [int]$env:CYTUS2_THREADS }

function Show-Download([string]$File, [long]$Bytes, [long]$Total) {
    $text = '{0}  {1:N1} MiB' -f $File, ($Bytes/1MB)
    if ($Total -gt 0) {
        $ratio = [Math]::Min(1.0, $Bytes/[double]$Total)
        $bars = [int][Math]::Floor(24*$ratio)
        $text += ' / {0:N1} MiB  [{1}{2}] {3,6:P1}' -f ($Total/1MB), ('#'*$bars), ('-'*(24-$bars)), $ratio
    }
    [Console]::Write(("`r" + $text + '   '))
}

function Receive-Parts($Source, $Target, $Total, $Count) {
    $jobs = @()
    try {
        $length = [long][Math]::Ceiling($Total/[double]$Count)
        for ($i=0; $i -lt $Count; $i++) {
            $part = "$Target.$i"
            $start = $i*$length
            $end = [Math]::Min([long]($Total-1), [long]($start+$length-1))
            $params = @('-q','-fsSL','--proto','=https','--connect-timeout','7','--speed-limit','1024','--speed-time','20','--max-time','900')
            if ($Source.StartsWith('https://api.github.com/')) { $params += @('-H', 'Accept:application/octet-stream') }
            if ($Count -gt 1) { $params += @('--range', "$start-$end", '--max-filesize', ($end-$start+1)) }
            $params += @('-o', ('"'+$part+'"'), ('"'+$Source+'"'))
            $proc = Start-Process -FilePath 'curl.exe' -ArgumentList $params -PassThru -WindowStyle Hidden
            $jobs += [pscustomobject]@{Process=$proc; Part=$part; Size=($end-$start+1)}
        }
        do {
            $running = $false
            $bytes = 0L
            foreach ($job in $jobs) {
                if (!$job.Process.HasExited) { $running = $true }
                elseif ($job.Process.ExitCode -ne 0) { throw "curl $($job.Process.ExitCode)" }
                if ([IO.File]::Exists($job.Part)) { $bytes += [IO.FileInfo]::new($job.Part).Length }
            }
            Show-Download $Name $bytes $Total
            if ($running) { Start-Sleep -Milliseconds 350 }
        } while ($running)
        $stream = [IO.File]::Create($Target)
        try {
            foreach ($job in $jobs) {
                $reader = [IO.File]::OpenRead($job.Part)
                try {
                    if ($Total -and $reader.Length -ne $job.Size) { throw '下载分段长度不符' }
                    $reader.CopyTo($stream)
                } finally { $reader.Dispose() }
            }
        } finally { $stream.Dispose() }
    } finally {
        foreach ($job in $jobs) {
            if (!$job.Process.HasExited) { $job.Process.Kill(); $job.Process.WaitForExit() }
            $job.Process.Dispose()
            Remove-Item -LiteralPath $job.Part -Force -ErrorAction SilentlyContinue
        }
        [Console]::WriteLine()
    }
}

function Get-ToolDigest([string]$File, [string]$Algorithm) {
    $hash = if ($Algorithm -eq 'SHA512') { [Security.Cryptography.SHA512]::Create() } else { [Security.Cryptography.SHA256]::Create() }
    $stream = [IO.File]::OpenRead($File)
    try { return [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose(); $hash.Dispose() }
}

function Get-VerifiedTool([string]$Name, [string[]]$Sources, [string]$Digest) {
    if ($Name -notmatch '^[a-zA-Z0-9][\w.-]+$' -or $Digest -notmatch '^([a-f0-9]{64}|[a-f0-9]{128})$') { throw '无效工具参数' }
    $algorithm = if ($Digest.Length -eq 64) { 'SHA256' } else { 'SHA512' }
    $target = Join-Path $kit $Name
    if ((Test-Path -LiteralPath $target) -and (Get-ToolDigest $target $algorithm) -eq $Digest) { return }
    $temp = "$target.$PID.part"
    # Only reuse pinned tool archives from nearby copies of this project.
    $parent = Split-Path $root -Parent
    if ($parent) {
        foreach ($dir in (Get-ChildItem -LiteralPath $parent -Directory -Filter 'cytus2*' -ErrorAction SilentlyContinue)) {
            $cached = Join-Path $dir.FullName ".local\oneclick\$Name"
            if ($cached -eq $target -or !(Test-Path -LiteralPath $cached -PathType Leaf)) { continue }
            try {
                Copy-Item -LiteralPath $cached -Destination $temp -Force
                if ((Get-ToolDigest $temp $algorithm) -eq $Digest) {
                    Move-Item -LiteralPath $temp -Destination $target -Force
                    Write-Host "复用已校验工具：$cached"
                    return
                }
            } catch { Write-Verbose $_ }
            finally { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
        }
    }
    foreach ($source in ($Sources | Select-Object -Unique)) {
        if ($source -notmatch '^https://[^"\s]+$') { continue }
        foreach ($route in (Get-DownloadRoutes ([uri]$source).Host)) {
            Set-DownloadRoute $route
            $label = if ($route -eq 'DIRECT') { '直连' } else { '代理' }
            Write-Host "[$label] 正在连接 $(([uri]$source).Host)  $Name"
            $headers = @(curl.exe -q -fsIL --proto '=https' --connect-timeout 6 --max-time 12 $source)
            if ($LASTEXITCODE -in 5,6,7,28,35,60) { Write-Host "连接失败 (curl $LASTEXITCODE)，切换线路或下载源"; continue }
            # Ignore lengths on redirect pages. HEAD may also be unsupported.
            for ($h=$headers.Count-1; $h -ge 0; $h--) {
                if ($headers[$h] -match '^HTTP/') { $headers = @($headers[$h..($headers.Count-1)]); break }
            }
            if ($LASTEXITCODE -ne 0) { $headers = @() }
            $total = 0L
            if (($headers -join "`n") -match '(?im)^content-length:\s*(\d+)\s*$') {
                $lengths = @($headers -match '^content-length:')
                $total = [long]($lengths[-1].Split(':')[1].Trim())
            }
            $counts = @(1)
            if ($total -gt 2MB -and $workers -gt 1 -and ($headers -match '^accept-ranges:\s*bytes')) { $counts = @($workers,1) }
            foreach ($count in $counts) {
                try {
                    Write-Host "$count 路下载"
                    Receive-Parts $source $temp $total $count
                    if ((Get-ToolDigest $temp $algorithm) -ne $Digest) { throw '文件校验失败' }
                    Move-Item -LiteralPath $temp -Destination $target -Force
                    return
                } catch {
                    Write-Host "$($_.Exception.Message)，尝试下一种下载方式"
                } finally { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
            }
        }
    }
    if ($Sources[0] -match '^https://github\.com/([\w.-]+/[\w.-]+)/releases/download/([\w.-]+)/([\w.-]+)$') {
        $api = "https://api.github.com/repos/$($Matches[1])/releases/tags/$($Matches[2])"
        $assetName = $Matches[3]
        Write-Host "尝试 GitHub Releases API  $Name"
        try {
            Set-DownloadRoute @(Get-DownloadRoutes "api.github.com")[0]
            $json = curl.exe -q -fsSL --proto '=https' --connect-timeout 8 --max-time 20 $api
            if ($LASTEXITCODE) { throw "curl $LASTEXITCODE" }
            $asset = ($json -join "`n" | ConvertFrom-Json).assets | Where-Object { $_.name -eq $assetName } | Select-Object -First 1
            if ($asset.url -notmatch '^https://api\.github\.com/repos/[\w.-]+/[\w.-]+/releases/assets/\d+$') { throw '找不到对应附件' }
            Receive-Parts $asset.url $temp $asset.size 1
            if ((Get-ToolDigest $temp $algorithm) -ne $Digest) { throw '文件校验失败' }
            Move-Item -LiteralPath $temp -Destination $target -Force
            return
        } catch { Write-Host "GitHub API 下载失败：$($_.Exception.Message)" }
        finally { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
    }
    throw "所有下载源均失败。可将校验正确的 $Name 放入 $kit 后重试。"
}

if ($Name) {
    $sources = @($Url)
    if ($Url.StartsWith('https://nodejs.org/dist/')) {
        $sources += $Url.Replace('https://nodejs.org/dist/', 'https://npmmirror.com/mirrors/node/')
    } elseif ($Url.StartsWith('https://registry.npmjs.org/')) {
        $sources += $Url.Replace('https://registry.npmjs.org/', 'https://registry.npmmirror.com/')
    } elseif ($Url.StartsWith('https://github.com/') -and $env:CYTUS2_PROXY_MODE -eq 'auto' -and $env:CYTUS2_GITHUB_PROXY) {
        $sources += $env:CYTUS2_GITHUB_PROXY.TrimEnd('/') + '/' + $Url
    }
    Get-VerifiedTool $Name $sources $Digest
    exit 0
}

function Select-Environment {
    Write-Host '1. 自动补齐缺失环境（项目目录内安装）'
    Write-Host '2. 手动安装（显示官网地址并退出）'
    $mode = $env:CYTUS2_ENV_MODE
    if (!$mode) { $mode = Read-Host '请选择 1 或 2' }
    if ($mode -in '1','auto') { return }
    if ($mode -notin '2','manual') { throw '未选择安装方式，已停止。' }
    Write-Host @"
    Python 3.12+ x64  https://www.python.org/downloads/windows/
    Node.js 22.12+    https://nodejs.org/en/download
    pnpm 12.15.0      https://pnpm.io/installation
    FFmpeg + ffprobe  https://ffmpeg.org/download.html
    请将所需工具加入 PATH。若缺 Python 库，请在项目根目录运行：
    python -m venv .venv
    .venv\Scripts\python.exe -m pip install -r tools\requirements-win.txt
    安装完成后重新打开启动脚本。
"@
    exit 2
}

if ($ToolsOnly) { Select-Environment; exit 0 }
$python = Join-Path $kit 'python\Scripts\python.exe'
$base = $null
$candidates = @($python)
$candidates += @(Get-Command python.exe,python3.exe -All -ErrorAction SilentlyContinue |
    Where-Object { $_.Source -notlike '*\Microsoft\WindowsApps\*' } |
    ForEach-Object { $_.Source })
if (Get-Command py.exe -ErrorAction SilentlyContinue) {
    try { $candidates += @(py.exe -0p 2>$null | ForEach-Object {
        if ($_ -match '([A-Za-z]:\\.*python.exe)\s*$') { $Matches[1] }
    }) } catch { Write-Verbose '无法读取 py 启动器列表' }
}
foreach ($exe in ($candidates | Select-Object -Unique)) {
    if (!(Test-Path -LiteralPath $exe)) { continue }
    try { & $exe -c 'import sys; sys.exit(0 if sys.version_info >= (3,12) and sys.maxsize > 2**32 else 1)' 2>$null } catch { continue }
    if ($LASTEXITCODE) { continue }
    if (!$base) { $base = $exe }
    try { & $exe -c 'import UnityPy, PIL' 2>$null } catch { continue }
    if (!$LASTEXITCODE -and $ResultFile) {
        Write-Host "复用本机 Python：$exe"
        [IO.File]::WriteAllText((Join-Path $root $ResultFile), $exe, [Text.UTF8Encoding]::new($false))
        exit 0
    }
}
if ($base) { Write-Host "复用 $base，需补齐 UnityPy / Pillow" }
else { Write-Host '未找到可用的 Python 3.12+ x64' }
Select-Environment

$uv = Join-Path $kit 'uv.exe'
$indexes = @($env:CYTUS2_PYPI, 'https://pypi.org/simple','https://pypi.tuna.tsinghua.edu.cn/simple','https://mirrors.aliyun.com/pypi/simple') | Where-Object { $_ } | Select-Object -Unique
if ($base -and $base -ne $python -and !(Test-Path -LiteralPath $uv)) {
    & $base -m venv (Join-Path $kit 'python')
    if (!$LASTEXITCODE) {
        foreach ($index in $indexes) {
            Set-DownloadRoute @(Get-DownloadRoutes ([uri]$index).Host)[0]
            & $python -m pip install --disable-pip-version-check --timeout 8 --retries 1 --index-url $index -r tools\requirements-win.txt
            if (!$LASTEXITCODE) { exit 0 }
        }
    }
    Write-Host '本机 pip 安装失败，尝试 uv'
}
if (!(Test-Path -LiteralPath $uv) -and (Get-Command uv.exe -ErrorAction SilentlyContinue)) {
    $uv = (Get-Command uv.exe).Source
}
$env:UV_CACHE_DIR = Join-Path $kit 'cache'
$env:UV_PYTHON_INSTALL_DIR = Join-Path $kit 'runtimes'
$env:UV_HTTP_RETRIES = '1'
$env:UV_HTTP_CONNECT_TIMEOUT = '7'
$env:UV_CONCURRENT_DOWNLOADS = "$workers"
$env:UV_NO_CONFIG = '1'
Write-Host '[1/3] 下载 Python 环境管理工具'
if (!(Test-Path -LiteralPath $uv)) {
    $file = '/packages/bf/58/06a44d31faa6c149eb8ff52b5f8788a1a7ab49a99600d648c49c96d0f53d/uv-0.14.0-py3-none-win_amd64.whl'
    $hosts = @($env:CYTUS2_UV_MIRROR,'https://files.pythonhosted.org','https://pypi.tuna.tsinghua.edu.cn','https://mirrors.aliyun.com/pypi') | Where-Object { $_ }
    Get-VerifiedTool 'uv.whl' @($hosts | ForEach-Object { $_.TrimEnd('/') + $file }) 'bf2aa77b0798ddc74520593c4a89f37deca603761eec08a792587a934f42ecb3'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead((Join-Path $kit 'uv.whl'))
    try {
        $entry = $archive.Entries.Where({$_.Name -eq 'uv.exe'})[0]
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, "$uv.tmp", $true)
        Move-Item -LiteralPath "$uv.tmp" -Destination $uv -Force
    } finally { $archive.Dispose() }
}
Write-Host '[2/3] 准备 Python 3.12'
if ($base -and $base -ne $python) {
    & $uv venv --allow-existing --no-project --python $base (Join-Path $kit 'python')
    if ($LASTEXITCODE) { throw '无法使用本机 Python 创建虚拟环境' }
} elseif (!$base) {
    $mirrors = @('', 'https://github.com/astral-sh/python-build-standalone/releases/download')
    if ($env:UV_PYTHON_INSTALL_MIRROR) { $mirrors = @($env:UV_PYTHON_INSTALL_MIRROR) + $mirrors }
    foreach ($mirror in $mirrors) {
        $server = if ($mirror) { ([uri]$mirror).Host } else { "github.com" }
        Set-DownloadRoute @(Get-DownloadRoutes $server)[0]
        $env:UV_PYTHON_INSTALL_MIRROR = $mirror
        & $uv venv --allow-existing --no-project --python 3.12 (Join-Path $kit 'python')
        if ($LASTEXITCODE -eq 0) { break }
        Write-Host 'Python 下载失败，切换来源'
    }
    if ($LASTEXITCODE -ne 0) { throw '无法安装 Python 3.12' }
}
Write-Host "[3/3] 安装依赖，最多 $workers 路并行"
foreach ($index in $indexes) {
    Write-Host "正在使用 $(([uri]$index).Host)"
    Set-DownloadRoute @(Get-DownloadRoutes ([uri]$index).Host)[0]
    & $uv pip install --python $python --default-index $index -r tools\requirements-win.txt
    if ($LASTEXITCODE -eq 0) { exit 0 }
    Write-Host '依赖安装失败，切换来源'
}
throw '所有 Python 依赖源均失败'
