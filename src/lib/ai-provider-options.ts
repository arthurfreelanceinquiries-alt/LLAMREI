import type { AiProviderId } from '../types/llamrei';

export const aiProviderLabels: Record<AiProviderId, string> = {
  auto: 'Otomatis',
  local: 'Aturan lokal',
  ollama: 'Ollama lokal',
  antigravity_cli: 'Antigravity CLI (agy)',
  opencode_zen: 'OpenCode Zen',
  openrouter: 'OpenRouter',
  opencode_cli: 'OpenCode CLI (Gratis Terverifikasi)',
  groq: 'Groq · harga belum terverifikasi',
  gemini: 'Gemini · harga belum terverifikasi',
};
