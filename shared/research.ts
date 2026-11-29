export interface ResearchWork {
  doi: string;
  title: string;
  authors: string[];
  authorCount: number;
  year: number | null;
  journal: string | null;
  kind: string | null;
  citation: string | null;
  doiUrl: string;
  sourceUrl: string;
  verifiedAt: string;
}

export interface ResearchPreview {
  id: string;
  work: ResearchWork;
  expiresAt: string;
}

export interface SavedResearchWork extends ResearchWork {
  savedAt: string;
  documents: Array<{ id: string; title: string }>;
}
