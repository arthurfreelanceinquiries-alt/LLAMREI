export const MEDIA_CAPABILITIES = ['microphone', 'screen', 'camera', 'computer_use'] as const;
export type MediaCapability = typeof MEDIA_CAPABILITIES[number];

export type JarvisOrbState = 'idle' | 'listening' | 'thinking' | 'acting' | 'speaking' | 'error';

export interface MediaPermissionRecord {
  capability: MediaCapability;
  optedIn: boolean;
  updatedAt: string | null;
  revokedAt: string | null;
}

export interface VoiceDirectionTelemetry {
  direction: 'stt' | 'tts';
  samples: number;
  interruptedCount: number;
  p50Ms: number | null;
  p95Ms: number | null;
  lastRecordedAt: string | null;
}

export interface VoiceEnginesStatus {
  browserSpeechRecognition: 'client_dependent';
  browserSpeechSynthesis: 'client_dependent';
  localWhisperAvailable: boolean;
  localPiperAvailable: boolean;
}

export interface VisionSnapshotItem {
  id: string;
  source: 'screen' | 'camera';
  title: string;
  width: number;
  height: number;
  mimeType: string;
  summaryText: string;
  dataUrl: string;
  savedToVaultId: string | null;
  createdAt: string;
}

export interface ComputerUseLogItem {
  id: string;
  action: string;
  url: string;
  outcome: 'ok' | 'denied' | 'failed';
  detail: string;
  createdAt: string;
}

export interface SandboxedPreviewResult {
  url: string;
  title: string;
  excerpt: string;
  contentType: string;
  untrustedExternalContent: true;
  retrievedAt: string;
}

export interface MediaStateSnapshot {
  permissions: Record<MediaCapability, MediaPermissionRecord>;
  telemetry: {
    stt: VoiceDirectionTelemetry;
    tts: VoiceDirectionTelemetry;
  };
  engines: VoiceEnginesStatus;
  snapshots: VisionSnapshotItem[];
  computerUseLogs: ComputerUseLogItem[];
}
