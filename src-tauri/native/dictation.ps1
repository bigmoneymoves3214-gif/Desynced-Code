param([switch]$CompileOnly)
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Speech
    $speech = [System.Speech.Recognition.SpeechRecognitionEngine].Assembly.Location
    Add-Type -ReferencedAssemblies @($speech) -TypeDefinition @'
using System;
using System.Speech.Recognition;
using System.Text;
using System.Threading;
public static class DesyncedDictation {
    public static void Listen() {
        using (var engine = new SpeechRecognitionEngine())
        using (var done = new ManualResetEvent(false)) {
            engine.LoadGrammar(new DictationGrammar());
            engine.SetInputToDefaultAudioDevice();
            engine.SpeechRecognized += (sender, args) => {
                var text = Convert.ToBase64String(Encoding.UTF8.GetBytes(args.Result.Text));
                Console.WriteLine("text " + text);
            };
            engine.RecognizeCompleted += (sender, args) => done.Set();
            engine.RecognizeAsync(RecognizeMode.Multiple);
            Console.WriteLine("ready");
            if (Console.ReadLine() == "stop" && !done.WaitOne(0)) {
                engine.RecognizeAsyncStop();
                if (!done.WaitOne(2500)) engine.RecognizeAsyncCancel();
            }
        }
    }
}
'@
    if (-not $CompileOnly) { [DesyncedDictation]::Listen() }
} catch {
    [Console]::WriteLine('error')
    exit 1
}
