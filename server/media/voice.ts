import { execFileSync } from 'node:child_process';
import type { VoiceDirectionTelemetry, VoiceEnginesStatus } from '../../shared/media.ts';
import { getDb } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';

interface VoiceMetricRow {
  duration_ms: number;
  interrupted: number;
  created_at: string;
}

function binaryAvailable(name: string): boolean {
  try {
    execFileSync('which', [name], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function probeLocalVoiceEngines(): VoiceEnginesStatus {
  return {
    browserSpeechRecognition: 'client_dependent',
    browserSpeechSynthesis: 'client_dependent',
    localWhisperAvailable: binaryAvailable('whisper') || binaryAvailable('whisper-cli'),
    localPiperAvailable: binaryAvailable('piper') || binaryAvailable('piper-tts'),
  };
}

export function recordVoiceMetric(input: {
  direction: unknown;
  provider?: unknown;
  durationMs: unknown;
  interrupted?: unknown;
}): VoiceDirectionTelemetry {
  if (input.direction !== 'stt' && input.direction !== 'tts') {
    throw new HttpBadRequestError(400, 'Arah telemetri suara harus stt atau tts.');
  }
  if (typeof input.durationMs !== 'number' || !Number.isFinite(input.durationMs) || input.durationMs < 0 || input.durationMs > 600_000) {
    throw new HttpBadRequestError(400, 'Durasi telemetri suara tidak valid.');
  }
  const provider = typeof input.provider === 'string' && input.provider.trim()
    ? input.provider.trim().slice(0, 64)
    : 'web_speech';
  const interrupted = input.interrupted === true ? 1 : 0;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO voice_metrics (id, direction, provider, duration_ms, interrupted, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(`vm_${crypto.randomUUID()}`, input.direction, provider, Math.round(input.durationMs), interrupted, now);

  return summarizeVoiceDirection(input.direction);
}

export function summarizeVoiceDirection(direction: 'stt' | 'tts'): VoiceDirectionTelemetry {
  const rows = getDb()
    .prepare(
      `SELECT duration_ms, interrupted, created_at
       FROM voice_metrics
       WHERE direction = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT 200`,
    )
    .all(direction) as unknown as VoiceMetricRow[];

  const durations = rows.map((row) => row.duration_ms).sort((a, b) => a - b);
  return {
    direction,
    samples: rows.length,
    interruptedCount: rows.reduce((sum, row) => sum + (row.interrupted === 1 ? 1 : 0), 0),
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    lastRecordedAt: rows[0]?.created_at ?? null,
  };
}

export function getVoiceTelemetry(): { stt: VoiceDirectionTelemetry; tts: VoiceDirectionTelemetry } {
  return {
    stt: summarizeVoiceDirection('stt'),
    tts: summarizeVoiceDirection('tts'),
  };
}
