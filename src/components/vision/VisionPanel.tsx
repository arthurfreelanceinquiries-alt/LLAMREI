import { Camera, ImagePlus, Monitor, RefreshCw, Square, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { visionLimits, type VisionAnswer, type VisionSource, type VisionStatus } from '../../../shared/vision';
import { apiErrorMessage, apiRequest } from '../../lib/api-client';
import { Control } from '../ui/Control';

const sourceLabels: Record<VisionSource, string> = { file: 'File gambar', screen: 'Layar', camera: 'Kamera' };
const acceptedTypes = ['image/jpeg', 'image/png', 'image/webp'];
const jpegPrefix = 'data:image/jpeg;base64,';

function makePreview(frame: CanvasImageSource, width: number, height: number): string {
  if (width < 1 || height < 1) throw new Error('Gambar belum tersedia.');
  const scale = Math.min(1, visionLimits.side / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Browser belum dapat menyiapkan gambar.');
  context.drawImage(frame, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.78, 0.53, 0.34]) {
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.startsWith(jpegPrefix) && url.length - jpegPrefix.length <= visionLimits.imageChars) return url;
  }
  throw new Error('Gambar terlalu besar setelah dikompresi.');
}

type LiveSource = Exclude<VisionSource, 'file'>;
type Capture = { source: LiveSource; stream: MediaStream | null };
type Frame = { source: VisionSource; url: string };

function stopTracks(stream?: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

export function VisionPanel() {
  const [status, setStatus] = useState<VisionStatus>();
  const [model, setModel] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [capture, setCapture] = useState<Capture>();
  const [videoReady, setVideoReady] = useState(false);
  const [frame, setFrame] = useState<Frame>();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<VisionAnswer>();
  const [error, setError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [loading, setLoading] = useState(false);
  const [processingFile, setProcessingFile] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const activeCapture = useRef<MediaStream | null>(null);
  const captureTimer = useRef<number | undefined>(undefined);
  const selection = useRef(0);
  const request = useRef<AbortController | null>(null);

  const releaseTracks = useCallback(() => {
    selection.current++;
    window.clearTimeout(captureTimer.current);
    stopTracks(activeCapture.current);
    activeCapture.current = null;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<VisionStatus>('/api/vision', { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setStatus(result);
      setModel((current) => result.models.includes(current) ? current : result.selectedModel ?? '');
      setCatalogError('');
    }).catch((error) => {
      if (!controller.signal.aborted) setCatalogError(apiErrorMessage(error, 'Status Ollama belum dapat dimuat.'));
    });
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    const stream = capture?.stream;
    if (!stream || !video.current) return;
    const element = video.current;
    element.srcObject = stream;
    return () => { element.srcObject = null; };
  }, [capture]);

  useEffect(() => {
    function handleVisibility() {
      if (!document.hidden) return;
      releaseTracks();
      setCapture(undefined);
      setProcessingFile(false);
      setVideoReady(false);
    }
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      releaseTracks();
      request.current?.abort();
    };
  }, [releaseTracks]);

  function releaseCapture() {
    releaseTracks();
    setCapture(undefined);
    setVideoReady(false);
  }

  async function chooseFile(image?: File) {
    if (!image) return;
    setError('');
    if (!acceptedTypes.includes(image.type) || image.size > visionLimits.sourceBytes) {
      setError('Pilih JPEG, PNG, atau WebP hingga 12 MB.');
      return;
    }
    const picked = ++selection.current;
    setProcessingFile(true);
    setAnswer(undefined);
    try {
      const bitmap = await createImageBitmap(image);
      try {
        if (selection.current === picked) setFrame({ source: 'file', url: makePreview(bitmap, bitmap.width, bitmap.height) });
      } finally { bitmap.close(); }
    } catch {
      if (selection.current === picked) setError('File belum dapat dibaca sebagai gambar.');
    } finally {
      if (selection.current === picked) setProcessingFile(false);
    }
  }

  async function beginCapture(source: LiveSource) {
    if (capture || activeCapture.current) return;
    const picked = ++selection.current;
    setError('');
    setAnswer(undefined);
    setCapture({ source, stream: null });
    try {
      const stream = source === 'screen'
        ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
        : await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      if (selection.current !== picked || document.hidden) {
        stopTracks(stream);
        return;
      }
      activeCapture.current = stream;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') {
        releaseCapture();
        setError('Sumber video telah berhenti.');
        return;
      }
      track.addEventListener('ended', () => {
        if (selection.current === picked) releaseCapture();
      }, { once: true });
      captureTimer.current = window.setTimeout(() => {
        if (selection.current !== picked) return;
        releaseCapture();
        setError('Pratinjau sumber berakhir setelah 30 detik.');
      }, 30_000);
      setCapture({ source, stream });
    } catch {
      if (selection.current !== picked) return;
      releaseCapture();
      setError(source === 'screen' ? 'Berbagi layar dibatalkan atau akses ditolak.' : 'Kamera belum dapat diakses.');
    }
  }

  function freezeFrame() {
    const element = video.current;
    if (!capture?.stream || !element || !videoReady) return;
    try {
      setFrame({ source: capture.source, url: makePreview(element, element.videoWidth, element.videoHeight) });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Cuplikan belum dapat disiapkan.');
    } finally { releaseCapture(); }
  }

  async function analyze() {
    if (!frame || !model || !question.trim() || capture || processingFile || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setAnswer(undefined);
    setError('');
    setLoading(true);
    try {
      const result = await apiRequest<VisionAnswer>('/api/vision/ask', {
        method: 'POST', signal: controller.signal, body: { image: frame.url.slice(jpegPrefix.length), model, question },
      });
      if (!controller.signal.aborted) setAnswer(result);
    } catch (error) {
      if (!controller.signal.aborted) setError(apiErrorMessage(error, 'Analisis gambar belum dapat diselesaikan.'));
    } finally {
      request.current = null;
      setLoading(false);
    }
  }

  const media = navigator.mediaDevices;
  const selecting = Boolean(capture) || processingFile;
  return <section aria-label="Analisis gambar lokal" className="min-w-0 space-y-3">
    <header className="flex flex-wrap items-center gap-2">
      <h3 className="min-w-0 flex-1 font-semibold">Analisis gambar lokal</h3>
      <Control aria-label="Perbarui model lokal" onClick={() => setRefresh((value) => value + 1)}><RefreshCw aria-hidden="true" /></Control>
    </header>
    <div className="grid grid-cols-2 gap-1.5">
      <Control className="ds-control--outline col-span-2" disabled={selecting || loading} onClick={() => file.current?.click()}><ImagePlus aria-hidden="true" /> Pilih gambar</Control>
      <input aria-label="Unggah file gambar" type="file" ref={file} accept={acceptedTypes.join(',')} tabIndex={-1} className="sr-only"
        onChange={(event) => { const image = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void chooseFile(image); }} />
      <Control className="ds-control--outline" disabled={selecting || loading || !media?.getDisplayMedia} onClick={() => void beginCapture('screen')}><Monitor aria-hidden="true" /> Bagikan layar</Control>
      <Control className="ds-control--outline" disabled={selecting || loading || !media?.getUserMedia} onClick={() => void beginCapture('camera')}><Camera aria-hidden="true" /> Aktifkan kamera</Control>
    </div>
    {processingFile && <p role="status" className="text-sm text-[var(--text-secondary)]">Menyiapkan pratinjau…</p>}
    {capture && <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-2">
      <p role="status" className="text-sm font-medium text-[var(--accent)]">{sourceLabels[capture.source]} · {capture.stream ? 'Aktif' : 'Menunggu izin'}</p>
      {capture.stream && <video ref={video} autoPlay playsInline muted onLoadedData={() => setVideoReady(true)} className="max-h-52 w-full rounded-md bg-black object-contain" />}
      <div className="flex flex-wrap gap-1">
        <Control className="ds-control--outline" onClick={releaseCapture}><Square aria-hidden="true" /> Hentikan sumber</Control>
        {capture.stream && <Control className="ds-control--primary" disabled={!videoReady} onClick={freezeFrame}>Ambil cuplikan</Control>}
      </div>
    </div>}
    {frame && <figure className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <figcaption className="text-sm font-medium">Pratinjau · {sourceLabels[frame.source]}</figcaption>
        <Control aria-label="Hapus pratinjau" disabled={loading} onClick={() => { setFrame(undefined); setAnswer(undefined); setError(''); }}><X aria-hidden="true" /></Control>
      </div>
      <img src={frame.url} alt="Cuplikan untuk analisis" className="max-h-52 w-full rounded-md bg-black object-contain" />
    </figure>}
    <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void analyze(); }}>
      {status?.models.length ? <label className="ds-label">Model Ollama<select className="ds-field" disabled={loading} value={model} onChange={(event) => setModel(event.target.value)}>
        {status.models.map((name) => <option key={name} value={name}>{name}</option>)}
      </select></label> : <p role="status" className="text-sm text-[var(--text-secondary)]">
        {status?.state === 'local_endpoint_required' ? 'Atur Ollama dengan alamat loopback.'
          : status?.state === 'offline' ? 'Ollama lokal belum dapat dihubungi.'
          : status?.state === 'online' ? 'Belum ada model Ollama lokal terpasang.' : 'Memeriksa Ollama lokal…'}
      </p>}
      {catalogError && <p role="alert" className="ds-note">{catalogError}</p>}
      <label className="ds-label">Pertanyaan gambar<textarea className="ds-field min-h-16 resize-y" required disabled={loading}
        maxLength={visionLimits.questionChars} rows={2} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Apa yang terlihat di cuplikan ini?" /></label>
      {error && <p role="alert" className="ds-note">{error}</p>}
      {loading ? <div role="status" className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-[var(--text-secondary)]">Menganalisis gambar…</p>
        <Control className="ds-control--outline" onClick={() => request.current?.abort()}>Hentikan analisis</Control>
      </div> : <Control type="submit" className="ds-control--primary" disabled={!frame || !question.trim() || !model || selecting}>Analisis gambar</Control>}
    </form>
    {answer && <article aria-label="Jawaban analisis" className="themed-card space-y-1 p-3 [overflow-wrap:anywhere]">
      <p className="text-xs text-[var(--text-secondary)]">{answer.model} · Ollama lokal</p>
      <p className="whitespace-pre-wrap text-sm">{answer.text}</p>
    </article>}
  </section>;
}
