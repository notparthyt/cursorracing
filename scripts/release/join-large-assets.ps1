param([string] $Directory = $PSScriptRoot)
$ErrorActionPreference = 'Stop'

$parts = Get-ChildItem -LiteralPath $Directory -File | Where-Object {
    $_.Name -match '^(CursorRacing-(?:Desktop\.exe|Rust\.exe|unsigned\.apk))\.part(\d{2})$'
}
if (!$parts) { throw "No CursorRacing release parts found in $Directory" }

foreach ($group in ($parts | Group-Object { [regex]::Match($_.Name, '^(?<base>.+)\.part\d{2}$').Groups['base'].Value })) {
    $ordered = @($group.Group | Sort-Object { [int]([regex]::Match($_.Name, '\.part(?<part>\d{2})$').Groups['part'].Value) })
    for ($index = 0; $index -lt $ordered.Count; $index++) {
        $expected = $index + 1
        $actual = [int]([regex]::Match($ordered[$index].Name, '\.part(?<part>\d{2})$').Groups['part'].Value)
        if ($actual -ne $expected) { throw "Missing part $expected for $($group.Name)" }
    }

    $destination = Join-Path $Directory $group.Name
    $stream = [IO.File]::Open($destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
        foreach ($part in $ordered) {
            $source = [IO.File]::OpenRead($part.FullName)
            try { $source.CopyTo($stream, 1MB) } finally { $source.Dispose() }
        }
        $stream.Flush()
    } catch {
        $stream.Dispose()
        Remove-Item -LiteralPath $destination -Force -ErrorAction SilentlyContinue
        throw
    } finally {
        if ($stream) { $stream.Dispose() }
    }
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $destination).Hash.ToLowerInvariant()
    Write-Output "$($group.Name): $hash"
}
