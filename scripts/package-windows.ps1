$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content (Join-Path $repo 'package.json') -Raw | ConvertFrom-Json).version
$dist = Join-Path $repo 'target/dist'
$staging = Join-Path ([IO.Path]::GetTempPath()) ("comic-studio-" + [guid]::NewGuid())
$package = Join-Path $staging 'Comic Studio'
$licenses = Join-Path $package 'Licenses'
$zip = Join-Path $dist "comic-studio-v$version-windows-x64.zip"
$server = $null

try {
    New-Item -ItemType Directory -Force -Path $dist, $licenses | Out-Null
    Copy-Item (Join-Path $repo 'target/x86_64-pc-windows-msvc/release/comic-studio.exe') $package
    Copy-Item (Join-Path $PSScriptRoot 'Start Comic Studio.cmd') $package
    Copy-Item (Join-Path $repo 'README.md') $package
    Copy-Item (Join-Path $repo 'public/fonts/*-OFL.txt') $licenses

    Compress-Archive -LiteralPath $package -DestinationPath $zip -Force
    Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $staging 'smoke')
    $installed = Join-Path $staging 'smoke/Comic Studio'
    $log = Join-Path $staging 'server.log'
    $env:PORT = '0'
    $server = Start-Process -FilePath (Join-Path $installed 'comic-studio.exe') `
        -WorkingDirectory $installed -RedirectStandardOutput $log -PassThru

    $url = $null
    for ($i = 0; $i -lt 50 -and -not $url; $i++) {
        if ($server.HasExited) { throw "Comic Studio exited with code $($server.ExitCode)." }
        $output = Get-Content $log -Raw -ErrorAction SilentlyContinue
        if ($output -and $output -match 'http://localhost:\d+') {
            $url = $Matches[0]
        } else {
            Start-Sleep -Milliseconds 200
        }
    }
    if (-not $url) { throw 'Comic Studio did not start.' }
    $runtime = Invoke-RestMethod "$url/api/runtime"
    if ($runtime.version -ne $version -or -not $runtime.canOpenFolder) { throw 'Unexpected Windows runtime.' }
    if ((Invoke-WebRequest "$url/").Content -notmatch 'Comic Studio') { throw 'Bundled editor did not load.' }

    $headers = @{ 'X-Comic-Studio' = '1' }
    $json = @{ Headers = $headers; ContentType = 'application/json' }
    $project = Invoke-RestMethod "$url/api/projects" @json -Method Post -Body '{"title":"Windows smoke test","layout":"classic"}'
    $project.title = 'Windows save test'
    $path = "$url/api/projects/$($project.id)"
    Invoke-RestMethod $path @json -Method Put -Body ($project | ConvertTo-Json -Depth 20 -Compress) | Out-Null
    if ((Invoke-RestMethod $path).title -ne $project.title) { throw 'Project did not survive a save and reload.' }

    $job = Invoke-RestMethod "$path/exports" @json -Method Post -Body '{"count":1}'
    $export = "$path/exports/$($job.token)"
    $png = Join-Path $staging 'sample.png'
    [IO.File]::WriteAllBytes($png, [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l3sAAAAASUVORK5CYII='))
    Invoke-RestMethod "$export/1" -Headers $headers -ContentType 'image/png' -Method Put -InFile $png | Out-Null
    $result = Invoke-RestMethod $export -Headers $headers -Method Post
    $pageFile = $result.files | Where-Object { $_ -like '*-trang-001.png' } | Select-Object -First 1
    if (-not $pageFile -or -not (Test-Path -LiteralPath (Join-Path $result.folder $pageFile))) { throw 'PNG export was not written.' }
    Write-Host "Windows ZIP passed launch, save, and export checks: $zip"
}
finally {
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id }
    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
}
