# Synthesize four fixed commands into memory. No audio device or user data.
param([string]$Whisper = "$PSScriptRoot\..\dist\aura-local\win-unpacked\resources\whisper")
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
    $voice.SelectVoice('Microsoft Zira Desktop')
    $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000, 'Sixteen', 'Mono')
    $clips = foreach ($text in @('Where is the font size?', 'Set it to fourteen.', 'Wait, make that sixteen.', 'Stop.')) {
        $pcm = [IO.MemoryStream]::new()
        try {
            $voice.SetOutputToAudioStream($pcm, $format)
            $voice.Speak($text)
            $voice.SetOutputToNull()
            [Convert]::ToBase64String($pcm.ToArray())
        } finally {
            $pcm.Dispose()
        }
    }
} finally {
    $voice.Dispose()
}
$clips | node "$PSScriptRoot\windows-speech.js" (Resolve-Path -LiteralPath $Whisper).Path
exit $LASTEXITCODE
