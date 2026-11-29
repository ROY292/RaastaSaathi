package com.raastasaathi.partner.voice;

import android.Manifest;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.Locale;

@CapacitorPlugin(name = "NativeVoice", permissions = {
        @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO})
})
public class NativeVoicePlugin extends Plugin {
    private SpeechRecognizer recognizer;
    private PluginCall recognitionCall;
    private TextToSpeech tts;
    private PluginCall speechCall;
    private int speechGeneration;
    private int ttsGeneration;
    private boolean ttsReady;

    @PluginMethod
    public void isRecognitionAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", SpeechRecognizer.isRecognitionAvailable(getContext()));
        call.resolve(result);
    }

    private static boolean supportedLanguage(String language) {
        return "en-IN".equals(language) || "hi-IN".equals(language);
    }

    @PluginMethod
    public void listen(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (recognitionCall != null) {
                call.reject("A microphone session is already active.", "BUSY");
                return;
            }
            if (!supportedLanguage(call.getString("language")) || call.getInt("sessionId") == null) {
                call.reject("A supported voice language and session are required.", "INVALID_INPUT");
                return;
            }
            if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                call.reject("Speech recognition is unavailable on this phone. Type your question instead.", "UNAVAILABLE");
                return;
            }
            recognitionCall = call;
            if (getPermissionState("microphone") != PermissionState.GRANTED) {
                requestPermissionForAlias("microphone", call, "microphoneResult");
            } else {
                startRecognition(call);
            }
        });
    }

    @PermissionCallback
    private void microphoneResult(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (recognitionCall != call) return;
            if (getPermissionState("microphone") != PermissionState.GRANTED) {
                failRecognition("Microphone permission was denied. Allow it in app settings or type your question.", "PERMISSION_DENIED");
                return;
            }
            startRecognition(call);
        });
    }

    private void startRecognition(PluginCall call) {
        try {
            recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle params) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float rmsdB) {}
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEndOfSpeech() {
                    if (recognitionCall != call) return;
                    JSObject event = new JSObject();
                    event.put("sessionId", call.getInt("sessionId"));
                    notifyListeners("recognitionProcessing", event);
                }
                @Override public void onError(int error) {
                    if (recognitionCall != call) return;
                    failRecognition(recognitionError(error), "RECOGNITION_FAILED");
                }
                @Override public void onResults(Bundle results) {
                    if (recognitionCall != call) return;
                    ArrayList<String> matches = results == null ? null : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    String transcript = matches == null || matches.isEmpty() || matches.get(0) == null ? "" : matches.get(0).trim();
                    if (transcript.isEmpty()) {
                        failRecognition("No speech was recognized. Please try again or type your question.", "NO_SPEECH");
                        return;
                    }
                    recognitionCall = null;
                    clearRecognizer();
                    JSObject result = new JSObject();
                    result.put("transcript", transcript);
                    call.resolve(result);
                }
                @Override public void onPartialResults(Bundle partialResults) {}
                @Override public void onEvent(int eventType, Bundle params) {}
            });
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, call.getString("language"));
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, call.getString("language"));
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            recognizer.startListening(intent);
        } catch (RuntimeException error) {
            failRecognition("Speech recognition could not start. Please try again or type your question.", "START_FAILED");
        }
    }

    private String recognitionError(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "Microphone permission was denied. Allow it in app settings or type your question.";
            case SpeechRecognizer.ERROR_NO_MATCH:
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                return "No speech was recognized. Please try again or type your question.";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "Speech recognition could not reach its service. Try again or type your question.";
            case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED:
            case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE:
                return "The selected language is unavailable in the phone's speech recognition service. Type your question instead.";
            default:
                return "Speech recognition failed. Please try again or type your question.";
        }
    }

    private void clearRecognizer() {
        if (recognizer != null) {
            recognizer.destroy();
            recognizer = null;
        }
    }

    private void failRecognition(String message, String code) {
        PluginCall pending = recognitionCall;
        recognitionCall = null;
        clearRecognizer();
        if (pending != null) pending.reject(message, code);
    }

    @PluginMethod
    public void finishRecognition(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (recognizer != null) {
                try {
                    recognizer.stopListening();
                } catch (RuntimeException error) {
                    failRecognition("Speech recognition could not finish. Please try again or type your question.", "STOP_FAILED");
                    call.reject("Speech recognition could not finish.", "STOP_FAILED");
                    return;
                }
            } else if (recognitionCall != null) {
                failRecognition("Microphone permission was not completed. Please try again or type your question.", "CANCELLED");
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void cancelRecognition(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (recognizer != null) recognizer.cancel();
            failRecognition("Microphone session was cancelled.", "CANCELLED");
            call.resolve();
        });
    }

    @PluginMethod
    public void speak(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            String text = call.getString("text");
            if (text == null || text.trim().isEmpty() || text.length() > TextToSpeech.getMaxSpeechInputLength()
                    || !supportedLanguage(call.getString("language"))) {
                call.reject("Speech text or language is invalid.", "INVALID_INPUT");
                return;
            }
            if (speechCall != null) {
                call.reject("Voice playback is already active.", "BUSY");
                return;
            }
            speechCall = call;
            int generation = ++speechGeneration;
            if (ttsReady && tts != null) {
                beginSpeaking(call, generation);
                return;
            }
            int engineGeneration = ++ttsGeneration;
            try {
                tts = new TextToSpeech(getContext(), status -> new Handler(Looper.getMainLooper()).post(() -> {
                    if (engineGeneration != ttsGeneration || tts == null) return;
                    if (status != TextToSpeech.SUCCESS) {
                        failSpeech("Voice playback could not start. Check the phone's text-to-speech settings.", "TTS_INIT_FAILED");
                        releaseTts();
                        return;
                    }
                    ttsReady = true;
                    if (speechCall == call && generation == speechGeneration) beginSpeaking(call, generation);
                }));
            } catch (RuntimeException error) {
                failSpeech("Voice playback could not start. Check the phone's text-to-speech settings.", "TTS_INIT_FAILED");
                releaseTts();
            }
        });
    }

    private void beginSpeaking(PluginCall call, int generation) {
        try {
            startSpeaking(call, generation);
        } catch (RuntimeException error) {
            failSpeech("Voice playback failed. Check the phone's text-to-speech settings.", "TTS_FAILED");
            releaseTts();
        }
    }

    private void startSpeaking(PluginCall call, int generation) {
        int languageStatus = tts.setLanguage(Locale.forLanguageTag(call.getString("language")));
        if (languageStatus < TextToSpeech.LANG_COUNTRY_AVAILABLE) {
            failSpeech("The selected language voice is unavailable. Install it in the phone's text-to-speech settings.", "LANGUAGE_UNAVAILABLE");
            return;
        }
        int listenerResult = tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String utteranceId) {}
            @Override public void onDone(String utteranceId) {
                if (String.valueOf(generation).equals(utteranceId))
                    getActivity().runOnUiThread(() -> finishSpeech(call, generation, null));
            }
            @Override public void onError(String utteranceId) {
                if (String.valueOf(generation).equals(utteranceId))
                    getActivity().runOnUiThread(() -> finishSpeech(call, generation, "Voice playback failed. Read the response instead."));
            }
        });
        if (listenerResult != TextToSpeech.SUCCESS) {
            failSpeech("Voice playback could not be monitored. Check the phone's text-to-speech settings.", "TTS_FAILED");
            return;
        }
        int result = tts.speak(call.getString("text"), TextToSpeech.QUEUE_FLUSH, null, String.valueOf(generation));
        if (result != TextToSpeech.SUCCESS) failSpeech("Voice playback failed. Read the response instead.", "TTS_FAILED");
    }

    private void finishSpeech(PluginCall call, int generation, String error) {
        if (speechCall != call || speechGeneration != generation) return;
        speechCall = null;
        if (error == null) call.resolve();
        else call.reject(error, "TTS_FAILED");
    }

    private void failSpeech(String message, String code) {
        PluginCall pending = speechCall;
        speechCall = null;
        if (pending != null) pending.reject(message, code);
    }

    private void stopSpeech() {
        ++speechGeneration;
        if (tts != null) tts.stop();
        PluginCall pending = speechCall;
        speechCall = null;
        if (pending != null) pending.resolve();
        if (!ttsReady && tts != null) releaseTts();
    }

    private void releaseTts() {
        ++ttsGeneration;
        ttsReady = false;
        if (tts != null) {
            tts.shutdown();
            tts = null;
        }
    }

    @PluginMethod
    public void stopSpeaking(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            stopSpeech();
            call.resolve();
        });
    }

    @Override
    protected void handleOnPause() {
        getActivity().runOnUiThread(() -> {
            if (recognizer != null) {
                recognizer.cancel();
                failRecognition("Microphone session stopped when the app went to the background.", "INTERRUPTED");
            }
            stopSpeech();
            releaseTts();
        });
    }

    @Override
    protected void handleOnDestroy() {
        getActivity().runOnUiThread(() -> {
            if (recognizer != null) recognizer.cancel();
            failRecognition("Microphone session stopped.", "INTERRUPTED");
            stopSpeech();
            releaseTts();
        });
    }
}
