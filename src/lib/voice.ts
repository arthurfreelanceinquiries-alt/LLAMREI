export type VoiceRoute = 'device' | 'browser';
export type LocalDictationState = 'ready' | 'language_missing' | 'unsupported';

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onstart: (() => void) | null;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
}

interface RecognitionConstructor {
  new (): BrowserSpeechRecognition;
  available?: (options: { langs: string[]; processLocally: true }) => Promise<string>;
}

const language = 'id-ID';

function recognitionConstructor(): RecognitionConstructor | undefined {
  const browser = window as typeof window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export function isVoiceRecognitionSupported(): boolean {
  return Boolean(recognitionConstructor());
}

export async function checkLocalDictation(): Promise<LocalDictationState> {
  const Recognition = recognitionConstructor();
  if (!Recognition || !('processLocally' in new Recognition())) return 'unsupported';
  if (!Recognition.available) return 'ready';
  return await Recognition.available({ langs: [language], processLocally: true }) === 'available' ? 'ready' : 'language_missing';
}

interface DictationCallbacks {
  onStart: () => void;
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
  onDone: () => void;
}

const dictationErrors: Record<string, string> = {
  'not-allowed': 'Izin mikrofon ditolak.',
  'service-not-allowed': 'Layanan dikte tidak diizinkan oleh browser.',
  'audio-capture': 'Mikrofon tidak tersedia.',
  'no-speech': 'Ucapan belum terdeteksi.',
  'language-not-supported': 'Paket bahasa dikte lokal belum tersedia.',
  network: 'Layanan dikte browser tidak dapat dihubungi.',
};

export function startVoiceDictation(route: VoiceRoute, callbacks: DictationCallbacks): () => void {
  const Recognition = recognitionConstructor();
  if (!Recognition) throw new Error('Dikte belum tersedia di browser ini.');
  const recognition = new Recognition();
  if (route === 'device' && !('processLocally' in recognition)) throw new Error('Dikte lokal belum tersedia di browser ini.');
  if ('processLocally' in recognition) recognition.processLocally = route === 'device';
  recognition.lang = language;
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  let finished = false;
  let timer: number | undefined;
  function finish(cancelled: boolean) {
    if (finished) return;
    finished = true;
    window.clearTimeout(timer);
    recognition.onstart = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    if (cancelled) {
      try { recognition.abort(); } catch { /* Recognition may already have stopped. */ }
    }
    callbacks.onDone();
  }
  recognition.onstart = callbacks.onStart;
  recognition.onresult = (event) => {
    const transcript = event.results[0]?.[0]?.transcript.trim();
    if (transcript) callbacks.onTranscript(transcript);
  };
  recognition.onerror = ({ error }) => {
    callbacks.onError(dictationErrors[error] ?? 'Dikte terhenti. Coba lagi atau lanjutkan dengan mengetik.');
    finish(true);
  };
  recognition.onend = () => finish(false);
  try {
    recognition.start();
    if (!finished) timer = window.setTimeout(() => finish(true), 20_000);
  } catch (error) {
    finish(true);
    throw error;
  }
  return () => finish(true);
}

function selectVoice(route: VoiceRoute): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const eligible = route === 'device' ? voices.filter((voice) => voice.localService === true) : voices;
  return eligible.find(({ lang }) => lang.toLowerCase().startsWith('id')) ?? eligible[0];
}

export function hasLocalPlayback(): boolean {
  return Boolean(selectVoice('device'));
}

export function speakLlamreiReply(text: string, route: VoiceRoute, onDone: (failed: boolean) => void): (() => void) | null {
  const synthesis = window.speechSynthesis;
  if (!synthesis || typeof SpeechSynthesisUtterance === 'undefined') return null;
  const voice = selectVoice(route);
  if (route === 'device' && !voice) return null;
  const utterance = new SpeechSynthesisUtterance(text.replace(/[*_`#]/g, '').slice(0, 400));
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang ?? language;
  utterance.rate = 1.05;

  let finished = false;
  let timer: number | undefined;
  function finish(failed: boolean, cancel: boolean) {
    if (finished) return;
    finished = true;
    window.clearTimeout(timer);
    utterance.onend = null;
    utterance.onerror = null;
    if (cancel) synthesis.cancel();
    onDone(failed);
  }
  utterance.onend = () => finish(false, false);
  utterance.onerror = () => finish(true, false);
  try {
    synthesis.cancel();
    synthesis.speak(utterance);
    if (!finished) timer = window.setTimeout(() => finish(true, true), 60_000);
  } catch {
    finish(true, true);
    return null;
  }
  return () => finish(false, true);
}
