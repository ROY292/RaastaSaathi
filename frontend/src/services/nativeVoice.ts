import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { VoiceLanguage } from "../hooks/useSpeechPlayback";

type NativeVoicePlugin = {
  isRecognitionAvailable(): Promise<{ available: boolean }>;
  listen(options: { language: VoiceLanguage; sessionId: number }): Promise<{ transcript: string }>;
  finishRecognition(): Promise<void>;
  cancelRecognition(): Promise<void>;
  speak(options: { text: string; language: VoiceLanguage }): Promise<void>;
  stopSpeaking(): Promise<void>;
  addListener(event: "recognitionProcessing", listener: (event: { sessionId: number }) => void): Promise<PluginListenerHandle>;
};

export const NativeVoice = registerPlugin<NativeVoicePlugin>("NativeVoice");
export const isNativeVoice = () => Capacitor.getPlatform() === "android";
