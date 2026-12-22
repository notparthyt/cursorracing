# PowerShell 7, JDK 17 and Android platform 36 with Build Tools 35.0.0.
param(
    [string] $Game = (Join-Path $PSScriptRoot '../artifacts/native-game'),
    [string] $Destination = (Join-Path $PSScriptRoot '../artifacts/CursorRacing-unsigned.apk')
)
$ErrorActionPreference = 'Stop'
$toolDir = Join-Path $env:ANDROID_HOME 'build-tools/35.0.0'
$platform = Join-Path $env:ANDROID_HOME 'platforms/android-36/android.jar'
$jdk = Join-Path $env:JAVA_HOME 'bin'
$tempRoot = Join-Path $env:TEMP 'android-local'
$work = New-Item -ItemType Directory -Path (Join-Path $tempRoot ([Guid]::NewGuid().ToString('N')))
function Invoke-AndroidTool([string] $Program, [string[]] $Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with $LASTEXITCODE" }
}

$classes = New-Item -ItemType Directory -Path "$work/classes"
Invoke-AndroidTool "$jdk/javac.exe" @('--release','8','-g:none','-cp',$platform,'-d',$classes,
    "$PSScriptRoot/GameAssets.java","$PSScriptRoot/RaceActivity.java")
Invoke-AndroidTool "$jdk/javac.exe" @('--release','8','-cp',$classes,'-d',$work,"$PSScriptRoot/GameAssetsTest.java")
Invoke-AndroidTool "$jdk/java.exe" @('-cp',"$classes;$work",'io.github.notparthyt.cursorracing.GameAssetsTest')
$classFiles = (Get-ChildItem $classes -File -Recurse -Filter '*.class').FullName
Invoke-AndroidTool "$jdk/java.exe" (@('-cp',"$toolDir/lib/d8.jar",'com.android.tools.r8.D8',
    '--release','--min-api','26','--lib',$platform,'--output',$work) + $classFiles)

$icons = New-Item -ItemType Directory -Path "$work/res/drawable-nodpi"
Copy-Item -LiteralPath "$PSScriptRoot/../public/branding/cursor-racing-icon-512.png" -Destination "$icons/icon.png"
Invoke-AndroidTool "$toolDir/aapt2.exe" @('compile','--dir',"$work/res",'-o',"$work/res.zip")
$base = "$work/unsigned.apk"
Invoke-AndroidTool "$toolDir/aapt2.exe" @('link','-I',$platform,'--manifest',"$PSScriptRoot/AndroidManifest.xml",
    '-o',$base,"$work/res.zip")

$root = (Resolve-Path -LiteralPath $Game).Path
$required = @('play.html','CREDITS.md','LICENSE','LICENSE-F1-MIT','THIRD_PARTY_NOTICES.md')
foreach ($id in 'nurburgring_gp_2016','spa_fenryr_2025','yas_marina_2021') {
    $required += "tracks/$id/track_data.json","tracks/$id/$id.glb"
}
$files = @{}
foreach ($file in Get-ChildItem -LiteralPath $root -Recurse -File -Force) {
    $name = [IO.Path]::GetRelativePath($root, $file.FullName).Replace('\','/')
    if ($file.LinkType -or $name -match '(^|/)\.|[^a-zA-Z0-9_./-]' -or $name -match '\.(map|ts|tsx|key|pem|pfx|jks|keystore)$') {
        throw "Unexpected staged game file $name"
    }
    # The APK owns its assets; a service worker cache would duplicate installed data.
    if ($name -notin 'sw.js','offline-manifest.json') { $files[$name] = $file.FullName }
}
foreach ($name in $required) {
    if (!$files.ContainsKey($name)) { throw "Missing required game file $name" }
}
foreach ($match in [Regex]::Matches((Get-Content "$root/play.html" -Raw), '(?:src|href)="/(_next/[^"?]+)')) {
    if (!$files.ContainsKey($match.Groups[1].Value)) { throw "Missing preload $match" }
}

# Store GLBs uncompressed so Android can stream large models directly from the archive.
$combined = "$work/combined.apk"
$zip = [IO.Compression.ZipFile]::Open($combined, 'Create')
try {
    # Update mode buffers new assets in memory until disposal. Stream the
    # resource archive first, then each of the large game models in turn.
    $resources = [IO.Compression.ZipFile]::OpenRead($base)
    try {
        foreach ($entry in $resources.Entries) {
            $target = $zip.CreateEntry($entry.FullName, 'NoCompression').Open()
            $source = $entry.Open()
            try { $source.CopyTo($target) } finally { $source.Dispose(); $target.Dispose() }
        }
    } finally { $resources.Dispose() }
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$work/classes.dex", 'classes.dex', 'NoCompression')
    foreach ($name in ($files.Keys | Sort-Object)) {
        $compression = if ($name -match '\.(js|css|json|txt|html|md|svg|wasm)$') { 'Fastest' } else { 'NoCompression' }
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $files[$name], "assets/game/$name", $compression)
    }
} finally { $zip.Dispose() }

$apk = "$work/aligned.apk"
Invoke-AndroidTool "$toolDir/zipalign.exe" @('4',$combined,$apk)
Invoke-AndroidTool "$toolDir/zipalign.exe" @('-c','4',$apk)
$manifest = Invoke-AndroidTool "$toolDir/aapt2.exe" @('dump','badging',$apk)
if ($manifest -match '^uses-permission' -or !($manifest -match "^launchable-activity: name='io.github.notparthyt.cursorracing.RaceActivity'")) {
    throw 'Unexpected Android permissions or launcher activity'
}
$zip = [IO.Compression.ZipFile]::OpenRead($apk)
try {
    foreach ($name in $files.Keys) {
        if ($zip.GetEntry("assets/game/$name").Length -ne (Get-Item -LiteralPath $files[$name]).Length) {
            throw "Asset size mismatch $name"
        }
    }
    if (!$zip.GetEntry('classes.dex') -or $zip.Entries.FullName -match '^META-INF/') { throw 'Unexpected DEX or signature layout' }
} finally { $zip.Dispose() }
$signature = & "$jdk/java.exe" -jar "$toolDir/lib/apksigner.jar" verify $apk 2>&1
if ($LASTEXITCODE -eq 0 -or "$signature" -notmatch 'Missing META-INF/MANIFEST.MF|No signatures|no signature') {
    throw "Expected an unsigned APK, got $signature"
}
Copy-Item -LiteralPath $apk -Destination $Destination
Write-Output "Verified unsigned APK with $($files.Count) local assets, aligned DEX and zero permissions."
Get-FileHash -LiteralPath $Destination -Algorithm SHA256
