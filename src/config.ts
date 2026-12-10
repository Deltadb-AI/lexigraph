import 'dotenv/config';
import { resolve } from 'node:path';

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  prefix: string;
}

export interface LexigraphConfig {
  dataDir: string;
  dbPath: string;
  extract: boolean;
  llm: LlmConfig | null;
  storage: 'local' | 's3';
  s3: S3Config | null;
  port: number;
  apiKey: string | null;
}

export function loadConfig(overrides: Partial<LexigraphConfig> = {}): LexigraphConfig {
  const dataDir = resolve(String(overrides.dataDir || process.env.LEXIGRAPH_DATA_DIR || './data'));
  const baseUrl = String(overrides.llm?.baseUrl || process.env.LEXIGRAPH_LLM_BASE_URL || '').replace(/\/+$/, '');
  const apiKey = String(overrides.llm?.apiKey || process.env.LEXIGRAPH_LLM_API_KEY || '');
  const model = String(overrides.llm?.model || process.env.LEXIGRAPH_LLM_MODEL || '');
  const storage = (overrides.storage || process.env.LEXIGRAPH_STORAGE_DRIVER || 'local') as 'local' | 's3';
  const bucket = String(process.env.LEXIGRAPH_S3_BUCKET || '');
  const s3 = storage === 's3' && bucket
    ? {
        endpoint: String(process.env.LEXIGRAPH_S3_ENDPOINT || ''),
        region: String(process.env.LEXIGRAPH_S3_REGION || 'auto'),
        bucket,
        accessKeyId: String(process.env.LEXIGRAPH_S3_ACCESS_KEY_ID || ''),
        secretAccessKey: String(process.env.LEXIGRAPH_S3_SECRET_ACCESS_KEY || ''),
        prefix: String(process.env.LEXIGRAPH_S3_PREFIX || 'lexigraph'),
      }
    : null;

  return {
    dataDir,
    dbPath: overrides.dbPath || resolve(dataDir, 'lexigraph.db'),
    extract: overrides.extract ?? process.env.LEXIGRAPH_EXTRACT !== 'false',
    llm: baseUrl && apiKey && model ? { baseUrl, apiKey, model } : null,
    storage: s3 ? 's3' : 'local',
    s3,
    port: overrides.port ?? Number(process.env.LEXIGRAPH_PORT || 8787),
    apiKey: overrides.apiKey ?? (process.env.LEXIGRAPH_API_KEY || null),
  };
}
