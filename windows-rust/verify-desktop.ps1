param([string]$Executable = "artifacts/CursorRacing.exe", [switch]$FullGrid, [switch]$Ultra, [switch]$Sustained)
$ErrorActionPreference = "Stop"
$mode = if ($FullGrid) { "--grid-test" } else { "--drive-test" }
if ($Sustained) { $mode = "--sustained-test" }
if ($Ultra) { $mode += " --ultra" }
$game = Start-Process -FilePath (Resolve-Path $Executable).Path -ArgumentList $mode -PassThru
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(210)
    do {
        Start-Sleep -Milliseconds 500
        $game.Refresh()
        if ($game.HasExited) { throw "Desktop exited with code $($game.ExitCode)" }
        $title = $game.MainWindowTitle
        if ($title -like "PASS *") {
            Write-Output $title
            if (!$game.CloseMainWindow() -or !$game.WaitForExit(10000)) { throw "Window failed to close" }
            if ($game.ExitCode -ne 0) { throw "Desktop exited with code $($game.ExitCode)" }
            return
        }
        if ($title -like "FAIL *") { throw $title }
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Drive timed out in $title"
} finally {
    if (!$game.HasExited) { $game.Kill() }
    $game.Dispose()
}
