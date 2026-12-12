// Phase 08 Voice Core: Interruptible TTS, STT latency telemetry, and bounded optional wake-phrase filter

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface VoiceTelemetrySample {
  direction: 'stt' | 'tts';
  provider: string;
  durationMs: number;
  interrupted: boolean;
}

let activeUtteranceId = 0;
let activeSpeakStartedAt = 0;
let activeTelemetryHook: ((sample: VoiceTelemetrySample) => void) | undefined;
let activeSpeakingListener: ((speaking: boolean) => void) | undefined;
let currentlySpeaking = false;

export function isVoiceRecognitionSupported(): boolean {
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function isLlamreiSpeaking(): boolean {
  return currentlySpeaking;
}

function setSpeakingState(next: boolean): void {
  currentlySpeaking = next;
  activeSpeakingListener?.(next);
}

export function stopLlamreiSpeech(interrupted = true): void {
  if (!isSpeechSynthesisSupported()) {
    setSpeakingState(false);
    return;
  }
  const wasSpeaking = currentlySpeaking || window.speechSynthesis.speaking;
  const elapsed = activeSpeakStartedAt > 0 ? Math.max(0, Math.round(performance.now() - activeSpeakStartedAt)) : 0;
  activeUtteranceId += 1;
  activeSpeakStartedAt = 0;
  window.speechSynthesis.cancel();
  if (wasSpeaking && interrupted && activeTelemetryHook) {
    activeTelemetryHook({ direction: 'tts', provider: 'web_speech', durationMs: elapsed, interrupted: true });
  }
  setSpeakingState(false);
}

export function startVoiceDictation(
  onTranscript: (text: string) => void,
  onError: (msg: string) => void,
  onDone: () => void,
  options: {
    wakePhraseOnly?: boolean;
    onMetric?: (sample: VoiceTelemetrySample) => void;
  } = {},
): () => void {
  // Always interrupt active TTS before opening microphone
  stopLlamreiSpeech(true);

  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) {
    onError('Browser ini tidak mendukung Web Speech API (pakai Chrome/Brave atau ketik langsung).');
    onDone();
    return () => {};
  }

  const startedAt = performance.now();
  let completed = false;
  let cancelledByUser = false;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    onDone();
  };

  const rec = new Ctor();
  rec.lang = 'id-ID';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.onresult = (ev) => {
    const raw = (ev.results?.[0]?.[0]?.transcript ?? '').trim();
    if (!raw) return;
    let transcript = raw;
    if (options.wakePhraseOnly) {
      const match = raw.match(/^(?:hey|hai|halo)\s+(?:jarvis|llamrei)[,:\s]*(.+)$/i);
      if (!match) {
        onError('Frasa pemicu ("Hai JARVIS / Hai LLAMREI") tidak terdeteksi.');
        return;
      }
      transcript = match[1].trim();
    }
    completed = true;
    options.onMetric?.({
      direction: 'stt',
      provider: 'web_speech',
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      interrupted: false,
    });
    if (transcript) onTranscript(transcript);
  };
  rec.onerror = (ev) => {
    if (!completed && options.onMetric) {
      options.onMetric({
        direction: 'stt',
        provider: 'web_speech',
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
        interrupted: true,
      });
    }
    onError(`Voice recognition error: ${ev.error}`);
    finish();
  };
  rec.onend = () => {
    if (!completed && cancelledByUser && options.onMetric) {
      options.onMetric({
        direction: 'stt',
        provider: 'web_speech',
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
        interrupted: true,
      });
    }
    finish();
  };
  try {
    rec.start();
  } catch (err) {
    onError(err instanceof Error ? err.message : 'Dikte belum dapat dimulai.');
    finish();
    return () => {};
  }
  return () => {
    cancelledByUser = true;
    try {
      rec.stop();
    } catch {
      finish();
    }
  };
}

export function speakLlamreiReply(
  text: string,
  options: {
    onStateChange?: (speaking: boolean) => void;
    onMetric?: (sample: VoiceTelemetrySample) => void;
  } = {},
): () => void {
  if (!isSpeechSynthesisSupported()) {
    options.onStateChange?.(false);
    return () => {};
  }
  stopLlamreiSpeech(true);
  const token = ++activeUtteranceId;
  activeTelemetryHook = options.onMetric;
  activeSpeakingListener = options.onStateChange;

  const clean = text.replace(/[*_`#[\]()>]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) {
    setSpeakingState(false);
    return () => {};
  }

  const utter = new SpeechSynthesisUtterance(clean.slice(0, 500));
  utter.lang = 'id-ID';
  utter.rate = 1.05;
  activeSpeakStartedAt = performance.now();
  setSpeakingState(true);

  utter.onend = () => {
    if (token !== activeUtteranceId) return;
    const elapsed = Math.max(0, Math.round(performance.now() - activeSpeakStartedAt));
    activeSpeakStartedAt = 0;
    setSpeakingState(false);
    options.onMetric?.({ direction: 'tts', provider: 'web_speech', durationMs: elapsed, interrupted: false });
  };

  utter.onerror = () => {
    if (token !== activeUtteranceId) return;
    activeSpeakStartedAt = 0;
    setSpeakingState(false);
  };

  try {
    window.speechSynthesis.speak(utter);
  } catch {
    if (token === activeUtteranceId) {
      activeSpeakStartedAt = 0;
      setSpeakingState(false);
    }
    return () => {};
  }
  return () => {
    if (token === activeUtteranceId) {
      stopLlamreiSpeech(true);
    }
  };
}
