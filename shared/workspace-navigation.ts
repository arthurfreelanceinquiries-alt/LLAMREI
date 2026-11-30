const destinations = {
  ringkasan: { tab: 'morning', title: 'Ringkasan Pagi' },
  tugas: { tab: 'clickup', title: 'Manajemen Tugas' },
  kalender: { tab: 'calendar', title: 'Kalender & Alarm' },
  vault: { tab: 'knowledge', title: 'Knowledge Vault' },
  inbox: { tab: 'inbox', title: 'Inbox' },
  misi: { tab: 'automation', title: 'Misi & Otomasi' },
} as const;

export type WorkspaceDestination = typeof destinations[keyof typeof destinations];

export function proposeWorkspaceNavigation(prompt: string): WorkspaceDestination | null {
  const match = /^buka\s+(ringkasan|tugas|kalender|vault|inbox|misi)$/i.exec(prompt.trim());
  return match ? destinations[match[1].toLowerCase() as keyof typeof destinations] : null;
}
