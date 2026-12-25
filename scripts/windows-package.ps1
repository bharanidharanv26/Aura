# Exercise an isolated Aura process and optionally a WinForms fixture or
# local page in a fresh Chrome profile. No SendKeys, clipboard or microphone.
param(
    [string]$Exe = "$PSScriptRoot\..\dist\aura-local\win-unpacked\Aura.exe",
    [switch]$Chrome,
    [switch]$Fixture,
    [switch]$Normal,
    [switch]$Baseline,
    [switch]$SpotifyReview
)
$ErrorActionPreference = 'Stop'
if ($Chrome -and $Fixture) { throw 'Choose one target per test' }
if ($Baseline -and ($Chrome -or $Fixture)) { throw 'The baseline checks only the original bar' }
if ($SpotifyReview -and ($Baseline -or $Chrome -or $Fixture)) { throw 'Run the review test separately' }
$withEditor = $Chrome -or $Fixture
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$file = (Resolve-Path -LiteralPath $Exe).Path
if ((Split-Path -Leaf $file) -ne 'Aura.exe') { throw 'Expected the unpacked Aura.exe' }
$profilePath = Join-Path ([IO.Path]::GetTempPath()) ("aura-smoke-" + [guid]::NewGuid())
[void][IO.Directory]::CreateDirectory($profilePath)
function Start-Isolated($program, $arguments) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $program
    $info.UseShellExecute = $false
    $info.Arguments = $arguments
    if ($arguments -ne '--standalone') {
        $info.Arguments = "--force-renderer-accessibility=complete --disable-background-networking $arguments"
    }
    foreach ($key in @($info.EnvironmentVariables.Keys)) {
        if ($key -match '(_API_KEY|_TOKEN|_SECRET)$|^(AURA_|OPENCODE_|ELECTRON_)') {
            $info.EnvironmentVariables.Remove($key)
        }
    }
    [Diagnostics.Process]::Start($info)
}
function Find-BarItem([string]$name, $owner = $process) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$name)
    if ($name -eq 'Font size') {
        $edit = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit)
        $condition = [Windows.Automation.AndCondition]::new($condition,$edit)
    }
    $deadline = $timer.ElapsedMilliseconds + 10000
    do {
        $owner.Refresh()
        if ($owner.HasExited) { throw "Test app exited early: $($owner.ExitCode)" }
        # An overlay or browser startup dialog may become MainWindowHandle.
        # Search only the top-level windows owned by the disposable process.
        $owned = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$owner.Id)
        $windows = [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children,$owned)
        foreach ($window in $windows) {
            if ($window.Current.ProcessId -ne $owner.Id) { throw 'Unexpected window' }
            $found = $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
            # Chromium can expose the title and current value as a single
            # button name, without a child for the section title.
            if (!$found -and $name -in 'Your AI','Ask before') {
                $button = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)
                foreach ($item in $window.FindAll([Windows.Automation.TreeScope]::Descendants,$button)) {
                    $label = $item.Current.Name
                    if ($label -and $label.StartsWith($name + ' ')) { $found = $item; break }
                }
            }
            if ($found) {
                if ($owner -eq $browser) { $script:editor = [IntPtr]$window.Current.NativeWindowHandle }
                else { $script:bar = [IntPtr]$window.Current.NativeWindowHandle }
                return $found
            }
        }
        Start-Sleep -Milliseconds 80
    } while ($timer.ElapsedMilliseconds -lt $deadline)
    if ($owner -eq $process) {
        foreach ($window in $windows) {
            $texts = $window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
            foreach ($item in $texts) {
                $message = $item.Current.Name
                if ($message -match '^(Font size|Show one editable|Check the font|Paused|Display changed|That didn|Try again|Stopped|Ask Aura|Send$|Local commands|Couldn.t find|Something went|Marked$|Settings|Close|Your AI|Ask before|Access|Voice|Start listening)') {
                    Write-Warning "Aura: $message"
                }
            }
        }
    }
    throw "Missing test control: $name"
}
function Submit-Local($command, $expected) {
    "Checking: $command"
    $field = Find-BarItem 'Ask Aura'
    if ($withEditor) { Assert-TestFocus }
    $field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($command)
    $send = Find-BarItem 'Send'
    if ($withEditor) { Assert-TestFocus }
    $send.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    [void](Find-BarItem $expected)
}
function Assert-TestFocus {
    $front = [Test.AuraForeground]::GetForegroundWindow()
    if ($front -eq [IntPtr]::Zero -or $browser.HasExited -or
        ($front -ne $editor -and $front -ne $bar)) {
        throw 'Foreground left the two disposable windows'
    }
}
$process = $browser = $null
$timer = [Diagnostics.Stopwatch]::StartNew()
try {
    $arguments = "--user-data-dir=`"$profilePath`""
    if ($Normal -or $Baseline) {
        # Normal startup without the person's profile, keys, microphone or
        # live requests. Submit only commands implemented by the tested build.
        $folder = Join-Path $profilePath 'Aura'
        [void][IO.Directory]::CreateDirectory($folder)
        $settings = Join-Path $folder 'preferences.json'
        @{onboarded=$true;language='en';autoListen=$false;automaticUpdates=$false;
          provider='gemini';reviewMode='matters';voice=$true} |
            ConvertTo-Json | Set-Content -LiteralPath $settings -Encoding Ascii
    } else {
        $arguments = "--local-only $arguments"
        $settings = Join-Path $profilePath 'Aura Local\preferences.json'
    }
    $process = Start-Isolated $file $arguments
    [void](Find-BarItem 'Ask Aura')
    "Launch to accessible bar: $($timer.ElapsedMilliseconds) ms"
    $process.Refresh()
    $cpu = $process.TotalProcessorTime.TotalMilliseconds
    $idle = $timer.ElapsedMilliseconds
    Start-Sleep -Milliseconds 2000
    $process.Refresh()
    $load = ($process.TotalProcessorTime.TotalMilliseconds - $cpu) * 100 / ($timer.ElapsedMilliseconds - $idle)
    "Main process: $([math]::Round($process.WorkingSet64/1MB,1)) MiB; $([math]::Round($load,2))% of one CPU over two seconds"
    if ($Normal -or $Baseline) {
        [void](Find-BarItem 'Start listening')
        $gear = Find-BarItem 'Settings'
        $gear.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        [void](Find-BarItem 'Your AI')
        [void](Find-BarItem 'Ask before')
        $close = Find-BarItem 'Close'
        $close.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        [void](Find-BarItem 'Ask Aura')
        'Normal startup and Settings passed.'
        if (!$withEditor) { Submit-Local 'label Hello' 'Done' }
        if ($Baseline) { return }
    }
    if ($SpotifyReview) {
        # Never invoke Allow. Test the visible destination, title and rejection
        # on a disposable profile, or refusal before review in local-only mode.
        if ($Normal) {
            Submit-Local 'Go Spotify and play Vibe Venuma song' 'Search and play on Spotify?'
            [void](Find-BarItem "Spotify will receive $([char]0x201c)Vibe Venuma$([char]0x201d). Playback may appear in your listening history.")
            [void](Find-BarItem 'Allow')
            $decline = Find-BarItem 'Cancel'
            $decline.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            [void](Find-BarItem 'Cancelled')
            'Spotify preview and cancellation passed.'
        } else {
            Submit-Local 'Play Vibe Venuma on Spotify' "Local commands only. Try $([char]0x201c)show numbers$([char]0x201d) or $([char]0x201c)where is the font size?$([char]0x201d)"
            'Local-only refusal passed.'
        }
        return
    }
    if ($withEditor) {
        Add-Type -Name AuraForeground -Namespace Test -MemberDefinition @'
            [System.Runtime.InteropServices.DllImport("user32.dll")]
            public static extern System.IntPtr GetForegroundWindow();
            [System.Runtime.InteropServices.DllImport("user32.dll")]
            public static extern bool SetForegroundWindow(System.IntPtr handle);
'@
        if ($Fixture) {
            $app = Join-Path $profilePath 'font.exe'
            & "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe "/out:$app" "$PSScriptRoot\..\test\fixtures\font-window.cs"
            if ($LASTEXITCODE -ne 0) { throw 'Could not build the font fixture' }
            $browser = Start-Isolated $app '--standalone'
            $proof = 'Value {0}; page 99; edits {1}'
        } else {
            $page = Join-Path $profilePath 'editor.html'
            @'
<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Aura disposable editor</title>
<main style="margin:20vh 10vw">
<label>Font size <input id="size" value="11" autofocus></label>
<label>Page size <input id="decoy" value="99"></label>
<p id="sample" contenteditable>Sample draft</p><p id="proof"></p></main>
<script>
const field = document.querySelector("#size");
let edits = 0;
function render() {
  sample.style.fontSize = field.value + "px";
  proof.textContent = `Rendered ${getComputedStyle(sample).fontSize}; page ${decoy.value}; edits ${edits}`;
}
document.addEventListener("input", () => { edits++; render(); });
render();
</script>
'@ | Set-Content -LiteralPath $page -Encoding UTF8
            $url = [uri]::new($page).AbsoluteUri
            $browser = Start-Isolated "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" `
                "--user-data-dir=`"$profilePath\Chrome`" --no-first-run --no-default-browser-check --disable-default-apps --disable-sync --disable-component-update --window-size=820,600 --window-position=120,120 --proxy-server=http://127.0.0.1:1 --host-resolver-rules=`"MAP * ~NOTFOUND`" --app=`"$url`""
            $proof = 'Rendered {0}px; page 99; edits {1}'
        }
        if (!$browser.WaitForInputIdle(8000)) { throw 'Editor did not start' }
        $browser.Refresh()
        if ($browser.MainWindowHandle -ne [IntPtr]::Zero -and !$browser.HasExited) {
            [void][Test.AuraForeground]::SetForegroundWindow($browser.MainWindowHandle)
        }
        [void](Find-BarItem ($proof -f 11,0) $browser)
        $font = Find-BarItem 'Font size' $browser
        if ($font.Current.ControlType -ne [Windows.Automation.ControlType]::Edit) {
            throw 'Expected an editable field in the disposable editor'
        }
        $font.SetFocus()
        $deadline = $timer.ElapsedMilliseconds + 4000
        while ([Test.AuraForeground]::GetForegroundWindow() -ne $editor -and $timer.ElapsedMilliseconds -lt $deadline) {
            Start-Sleep -Milliseconds 80
        }
        $front = [Test.AuraForeground]::GetForegroundWindow()
        if ($front -ne $editor) {
            if ($front -eq [IntPtr]::Zero) { throw 'No foreground window on the test desktop' }
            if ($front -eq $bar) { throw 'Aura still owns the foreground' }
            throw 'Windows kept another window in front of the test editor'
        }
        Start-Sleep -Milliseconds 350
        $helper = Join-Path (Split-Path $file) 'resources\controls\aura-controls.exe'
        $probe = @{self=$PID; font=$editor.ToString()} | ConvertTo-Json -Compress
        $info = [Diagnostics.ProcessStartInfo]::new()
        $info.FileName = $helper
        $info.UseShellExecute = $false
        $info.CreateNoWindow = $true
        $info.RedirectStandardInput = $info.RedirectStandardOutput = $true
        $info.EnvironmentVariables.Clear()
        $info.EnvironmentVariables['SystemRoot'] = $env:SystemRoot
        $reader = [Diagnostics.Process]::Start($info)
        $reader.StandardInput.WriteLine($probe)
        $reader.StandardInput.Close()
        if (!$reader.WaitForExit(3000)) { $reader.Kill(); throw 'Helper timeout' }
        $answer = $reader.StandardOutput.ReadToEnd().Trim() -split '\r?\n'
        if ($reader.ExitCode -ne 0 -or $answer.Count -ne 2 -or
            ($answer[1] | ConvertFrom-Json).pid -ne $browser.Id -or
            ($answer[1] | ConvertFrom-Json).value -ne 11) {
            throw "Packaged helper did not identify the disposable editor (foreground: $([Test.AuraForeground]::GetForegroundWindow() -eq $editor), UIA process matches: $($font.Current.ProcessId -eq $browser.Id), visible: $(!$font.Current.IsOffscreen))"
        }
        'Packaged helper verified the editor process and initial value.'
        # No focus calls after the guide: a change of target must stop the test.
        Submit-Local 'Where is the font size?' 'Font size: 11.'
        Submit-Local 'Set it to 14.' 'Font size changed from 11 to 14.'
        [void](Find-BarItem ($proof -f 14,1) $browser)
        Submit-Local 'Wait, make that 16.' 'Font size changed from 14 to 16.'
        [void](Find-BarItem ($proof -f 16,2) $browser)
        Submit-Local 'Stop.' 'Stopped'
        Submit-Local 'Set it to 18.' 'Show one editable font size and ask again.'
        [void](Find-BarItem ($proof -f 16,2) $browser)
        'Editor: 11 -> 14 -> 16, unchanged decoy and no write after Stop.'
    }
    $start = $timer.ElapsedMilliseconds
    Submit-Local 'manual reply: AURA local smoke' 'AURA local smoke'
    [void](Find-BarItem 'Copy report')
    "Local report and Copy report button: $($timer.ElapsedMilliseconds - $start) ms"
    if (!$withEditor) {
        Submit-Local 'stop shortcut' 'Emergency stop: Control+Shift+F12'
        # Hold an unused combination for one command. No key events are sent.
        Add-Type -Name Shortcut -Namespace Test -MemberDefinition @'
            [System.Runtime.InteropServices.DllImport("user32.dll")]
            public static extern bool RegisterHotKey(System.IntPtr hwnd, int id, uint modifiers, uint key);
            [System.Runtime.InteropServices.DllImport("user32.dll")]
            public static extern bool UnregisterHotKey(System.IntPtr hwnd, int id);
'@
        if (![Test.Shortcut]::RegisterHotKey([IntPtr]::Zero, 319, 6, 0x86)) {
            throw 'Cannot reserve Control+Shift+F23 for the conflict test'
        }
        try {
            Submit-Local 'stop shortcut Control+Shift+F23' "That setting couldn$([char]0x2019)t be changed."
        } finally {
            if (![Test.Shortcut]::UnregisterHotKey([IntPtr]::Zero, 319)) { throw 'Shortcut cleanup failed' }
        }
        Submit-Local 'stop shortcut' 'Emergency stop: Control+Shift+F12'
        Submit-Local 'stop shortcut Control+Shift+F23' 'Emergency stop: Control+Shift+F23'
        Submit-Local 'stop shortcut Control+Shift+F12' 'Emergency stop: Control+Shift+F12'
        Submit-Local 'history on' 'Task history: On'
        Submit-Local 'manual reply: local history test' 'local history test'
        $saved = Get-Content -Raw -LiteralPath $settings | ConvertFrom-Json
        $entry = $saved.taskHistory[0]
        if ($saved.taskHistory.Count -ne 1 -or $entry.category -ne 'Manual reply for ChatGPT' -or
            !$entry.time -or ($entry.PSObject.Properties.Name -join ',') -ne 'time,category') {
            throw 'Invalid local history entry'
        }
        Submit-Local 'forget history' 'Task history: Off'
        $saved = Get-Content -Raw -LiteralPath $settings | ConvertFrom-Json
        if ($saved.taskHistory -or $saved.historyEnabled) { throw 'History was not removed' }
        Submit-Local 'task history' 'No task summaries saved.'
        'Verified shortcut registration, conflict, replacement, opt-in summary and deletion.'
    }
} finally {
    $forced = $false
    foreach ($child in @($process, $browser)) {
        if ($child -and !$child.HasExited) {
            [void]$child.CloseMainWindow()
            if (!$child.WaitForExit(5000)) {
                $child.Kill()
                $child.WaitForExit()
                $forced = $true
            }
        }
    }
    Remove-Item -LiteralPath $profilePath -Recurse -Force
    if ($forced) { throw 'Isolated app needed forced shutdown' }
    if ($process) {
        if ($process.ExitCode -ne 0) { throw "Exit code $($process.ExitCode)" }
        $left = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($process.Id)" |
            Where-Object Name -in 'Aura.exe','aura-controls.exe','whisper-server.exe','llama-server.exe'
        if ($left) { throw 'A child process was left running' }
        'Graceful exit; no surviving direct Aura children.'
    }
}
