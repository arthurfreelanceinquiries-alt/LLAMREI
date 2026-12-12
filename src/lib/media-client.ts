import type {
  MediaCapability,
  MediaPermissionRecord,
  MediaStateSnapshot,
  SandboxedPreviewResult,
  VisionSnapshotItem,
} from '../../shared/media';
import { apiRequest } from './api-client';
import type { VoiceTelemetrySample } from './voice';

export async function fetchMediaState(): Promise<MediaStateSnapshot> {
  return apiRequest<MediaStateSnapshot>('/api/media/state');
}

export async function updateMediaPermission(
  capability: MediaCapability,
  optedIn: boolean,
): Promise<Record<MediaCapability, MediaPermissionRecord>> {
  const res = await apiRequest<{ permissions: Record<MediaCapability, MediaPermissionRecord> }>('/api/media/permissions', {
    method: 'PATCH',
    body: { capability, optedIn },
  });
  return res.permissions;
}

export async function reportVoiceTelemetry(sample: VoiceTelemetrySample): Promise<void> {
  await apiRequest('/api/media/voice/telemetry', {
    method: 'POST',
    body: sample,
  });
}

export async function saveVisionSnapshotRequest(input: {
  source: 'screen' | 'camera';
  title: string;
  width: number;
  height: number;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dataUrl: string;
  summaryText?: string;
  saveToVault?: boolean;
}): Promise<VisionSnapshotItem> {
  return apiRequest<VisionSnapshotItem>('/api/media/vision/snapshots', {
    method: 'POST',
    body: input,
  });
}

export async function deleteVisionSnapshotRequest(id: string): Promise<void> {
  await apiRequest(`/api/media/vision/snapshots/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function previewSandboxedWebpageRequest(url: string): Promise<SandboxedPreviewResult> {
  return apiRequest<SandboxedPreviewResult>('/api/media/computer-use/preview', {
    method: 'POST',
    body: { url },
  });
}

export function captureBoundedFrameFromVideo(
  video: HTMLVideoElement,
  maxDimension = 960,
): { dataUrl: string; width: number; height: number; mimeType: 'image/jpeg' } | null {
  const srcW = video.videoWidth;
  const srcH = video.videoHeight;
  if (!srcW || !srcH) return null;
  const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);

  let quality = 0.78;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > 650_000 && quality > 0.35) {
    quality -= 0.12;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return { dataUrl, width, height, mimeType: 'image/jpeg' };
}
