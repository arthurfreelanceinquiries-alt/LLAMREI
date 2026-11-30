CREATE TABLE research_items (
  doi TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
  saved_at TEXT NOT NULL
);

CREATE TABLE research_links (
  doi TEXT NOT NULL REFERENCES research_items(doi) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES workspace_docs(id) ON DELETE CASCADE,
  PRIMARY KEY (doi, document_id)
);

CREATE INDEX research_links_document ON research_links(document_id);
CREATE INDEX research_items_recent ON research_items(saved_at DESC);
