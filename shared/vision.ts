export const visionLimits = { sourceBytes: 12 * 1024 * 1024, imageChars: 640_000, side: 1280, questionChars: 1200 };
export type VisionSource = 'file' | 'screen' | 'camera';
export interface VisionStatus {
  state: 'online' | 'offline' | 'local_endpoint_required';
  models: string[];
  selectedModel: string | null;
}
export interface VisionAnswer {
  model: string;
  text: string;
}
