declare namespace Cloudflare {
  interface Env {
    MCP_CACHE_TTL_MS?: string;
    MCP_READ_TTL_MS?: string;
    ALLOWED_READ_FOLDERS?: string;
    ENABLE_RERANK?: string;
    ENABLE_BOOST?: string;
    BOOST_FOLDER_WEIGHTS?: string;
    BOOST_RECENCY_WEIGHT?: string;
    MCP_TOKEN_RO?: string;
    INDEX_DISPATCH_REPO?: string;
    INDEX_DISPATCH_TOKEN?: string;
    TAG_METADATA_SLOTS?: string;
    DB?: D1Database;
    ENABLE_HYBRID?: string;
  }
}

interface Env {
  MCP_CACHE_TTL_MS?: string;
  MCP_READ_TTL_MS?: string;
  ALLOWED_READ_FOLDERS?: string;
  ENABLE_RERANK?: string;
  ENABLE_BOOST?: string;
  BOOST_FOLDER_WEIGHTS?: string;
  BOOST_RECENCY_WEIGHT?: string;
  MCP_TOKEN_RO?: string;
  INDEX_DISPATCH_REPO?: string;
  INDEX_DISPATCH_TOKEN?: string;
  TAG_METADATA_SLOTS?: string;
  DB?: D1Database;
  ENABLE_HYBRID?: string;
}
