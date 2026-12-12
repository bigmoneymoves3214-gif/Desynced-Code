#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>
#import <Speech/Speech.h>

typedef void (*DictationEvent)(const char *, const char *, const char *);
static DictationEvent notify;
static NSString *token;
static AVAudioEngine *engine;
static SFSpeechRecognizer *recognizer;
static SFSpeechAudioBufferRecognitionRequest *request;
static SFSpeechRecognitionTask *task;
static NSString *transcript;
static BOOL finishing;

static void endDictation(NSString *kind, NSString *text) {
    NSString *id = token;
    if (!id) return;
    token = nil;
    if (engine) {
        [engine stop];
        [engine.inputNode removeTapOnBus:0];
    }
    [task cancel];
    task = nil;
    request = nil;
    engine = nil;
    recognizer = nil;
    transcript = nil;
    finishing = NO;
    notify(id.UTF8String, kind.UTF8String, text.UTF8String);
}

static void deliverTranscript(void) {
    if (transcript.length) notify(token.UTF8String, "text", transcript.UTF8String);
    endDictation(@"end", @"");
}

static void stopDictation(void) {
    if (finishing) return;
    finishing = YES;
    if (!task) {
        endDictation(@"end", @"");
        return;
    }
    [engine stop];
    [request endAudio];
    [task finish];
    NSString *id = token;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        if ([token isEqualToString:id]) deliverTranscript();
    });
}

static void listenToMicrophone(NSString *id) {
    recognizer = [[SFSpeechRecognizer alloc] init];
    if (!recognizer.isAvailable) {
        endDictation(@"error", @"Apple Speech is unavailable for your current language.");
        return;
    }
    request = [[SFSpeechAudioBufferRecognitionRequest alloc] init];
    request.shouldReportPartialResults = YES;
    request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition;
    request.taskHint = SFSpeechRecognitionTaskHintDictation;
    AVAudioEngine *capture = [[AVAudioEngine alloc] init];
    AVAudioInputNode *input = capture.inputNode;
    AVAudioFormat *format = [input outputFormatForBus:0];
    if (!format.channelCount || format.sampleRate <= 0) {
        endDictation(@"error", @"No microphone is available.");
        return;
    }
    SFSpeechAudioBufferRecognitionRequest *audio = request;
    [input installTapOnBus:0 bufferSize:1024 format:format block:^(AVAudioPCMBuffer *buffer, AVAudioTime *time) {
        (void)time;
        [audio appendAudioPCMBuffer:buffer];
    }];
    engine = capture;
    task = [recognizer recognitionTaskWithRequest:request resultHandler:^(SFSpeechRecognitionResult *result, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (![token isEqualToString:id]) return;
            if (result) transcript = result.bestTranscription.formattedString;
            if (result.isFinal || (error && finishing)) {
                deliverTranscript();
            } else if (error) {
                if (transcript.length) notify(token.UTF8String, "text", transcript.UTF8String);
                endDictation(@"error", @"Apple Speech stopped. Check speech and microphone permissions in System Settings.");
            }
        });
    }];
    NSError *error = nil;
    if (![engine startAndReturnError:&error]) {
        endDictation(@"error", @"Could not start the microphone. Check Sound input and microphone access in System Settings.");
        return;
    }
    notify(id.UTF8String, "ready", "");
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 60 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        if ([token isEqualToString:id]) stopDictation();
    });
}

void desynced_dictation_start(const char *value, DictationEvent callback) {
    NSString *id = [NSString stringWithUTF8String:value];
    dispatch_async(dispatch_get_main_queue(), ^{
        notify = callback;
        token = id;
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL allowed) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (![token isEqualToString:id]) return;
                if (!allowed) {
                    endDictation(@"error", @"Allow Desynced to use the microphone in System Settings.");
                    return;
                }
                [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus status) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        if (![token isEqualToString:id]) return;
                        if (status == SFSpeechRecognizerAuthorizationStatusAuthorized) listenToMicrophone(id);
                        else endDictation(@"error", @"Allow Desynced to use Speech Recognition in System Settings.");
                    });
                }];
            });
        }];
    });
}

void desynced_dictation_stop(const char *value, bool cancel) {
    NSString *id = [NSString stringWithUTF8String:value];
    dispatch_async(dispatch_get_main_queue(), ^{
        if (![token isEqualToString:id]) return;
        if (cancel) endDictation(@"end", @"");
        else stopDictation();
    });
}
