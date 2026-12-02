/**
 * NVK Agent — local-model download integrity (v0.1.10, 2026-12-02).
 *
 * The local-model path was provable only as "it loaded" — the download
 * size was a stale guess (~350 MB in copy; the real weights file is
 * 482,326,147 bytes) and nothing ever checked the bytes that arrived.
 * This module makes the download verifiable without the owner's phone:
 *
 *   1. Hub metadata — the Hugging Face tree API for the model's `onnx/`
 *      directory lists every weights file with its byte size and its
 *      LFS oid, which for LFS files IS the SHA-256 of the file content.
 *      Verified live 2026-12-02 for the default model:
 *      `onnx/decoder_model_merged_quantized.onnx`, 482,326,147 bytes,
 *      LFS oid 068cad70fa3850652e6ebc0ad7a49847568f32e6eda5a8527e5893de9a7b8939
 *      (the same value the resolve URL returns as X-Linked-ETag — two
 *      independent sources agree).
 *   2. Cached-weights verification — after a load, the weights file is
 *      read back from the browser Cache API store transformers.js uses
 *      ('transformers-cache'), its real byte size is measured and its
 *      SHA-256 is computed, then both are compared to the hub metadata.
 *      A model whose hash is unknown is labelled "integrity unverified",
 *      never "verified" — the same rule the model registry already
 *      applies to expectedSha256.
 *
 * Which file transformers.js loads: @xenova/transformers 2.17.2,
 * quantized=true by default, so a decoder-only model (Qwen) loads
 * `onnx/decoder_model_merged_quantized.onnx`; an encoder-decoder model
 * (Flan-T5) loads `encoder_model_quantized` + `decoder_model_merged`
 * (quantized); distilgpt2 loads `model_quantized.onnx`. Verified
 * against node_modules/@xenova/transformers/src/models.js:122,763.
 * Nothing here downloads weights — it only reads metadata and the
 * already-cached file.
 */

export interface HubWeightsFile {
  /** Repo-relative path, e.g. 'onnx/decoder_model_merged_quantized.onnx'. */
  file: string;
  sizeBytes: number;
  /** LFS oid = SHA-256 of the file content. Null when the hub gives none. */
  sha256: string | null;
}

/**
 * Weights files transformers.js loads per catalog model (quantized
 * default). The file NAME is library behavior, not a guess — see the
 * header. A model missing from this map verifies nothing: its files
 * are reported as unverified, never invented.
 */
export const WEIGHTS_FILES: Record<string, string[]> = {
  'Xenova/Qwen1.5-0.5B-Chat': ['onnx/decoder_model_merged_quantized.onnx'],
  'Xenova/LaMini-Flan-T5-248M': [
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
  ],
  'Xenova/LaMini-Flan-T5-783M': [
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
  ],
  'Xenova/distilgpt2': ['onnx/model_quantized.onnx'],
};

const HF_API = 'https://huggingface.co/api/models';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * SHA-256 of bytes, hex-encoded. Uses the platform WebCrypto
 * (globalThis.crypto.subtle) — present in browsers and in Node 19+.
 * Returns null when WebCrypto is unavailable instead of throwing.
 */
export async function sha256Hex(data: Uint8Array): Promise<string | null> {
  try {
    const subtle = (globalThis as any).crypto?.subtle;
    if (!subtle) return null;
    const digest = await subtle.digest('SHA-256', data as BufferSource);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

/**
 * Fetch the hub metadata for a model's weights files: byte size +
 * LFS SHA-256 per file. Returns null on any failure (network, bad
 * JSON, unknown model) — the caller reports "integrity unverified",
 * never a fabricated hash. The fetch implementation is injectable so
 * tests can stub it; the default is the global fetch.
 */
export async function fetchHubWeightsMeta(
  modelId: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<HubWeightsFile[] | null> {
  const files = WEIGHTS_FILES[modelId];
  if (!files) return null;
  let res: Response;
  try {
    res = await fetchImpl(`${HF_API}/${modelId}/tree/main/onnx`);
  } catch {
    return null;
  }
  if (!res.ok) return null;
  let entries: any;
  try {
    entries = await res.json();
  } catch {
    return null;
  }
  if (!Array.isArray(entries)) return null;
  const byPath = new Map<string, any>(entries.map((e: any) => [e?.path, e]));
  const meta: HubWeightsFile[] = [];
  for (const file of files) {
    const entry = byPath.get(file);
    if (!entry || typeof entry.size !== 'number') return null;
    meta.push({
      file,
      sizeBytes: entry.size,
      sha256:
        typeof entry?.lfs?.oid === 'string' && /^[0-9a-f]{64}$/.test(entry.lfs.oid)
          ? entry.lfs.oid
          : null,
    });
  }
  return meta;
}

export interface WeightsFileReport {
  file: string;
  found: boolean;
  cachedBytes: number | null;
  sha256: string | null;
  expectedBytes: number | null;
  expectedSha256: string | null;
  sizeMatches: boolean | null;
  shaMatches: boolean | null;
}

export type IntegrityOverall = 'verified' | 'mismatch' | 'unverified' | 'unavailable';

export interface WeightsIntegrityReport {
  /** False when the Cache API is absent (Node, or a denied store). */
  available: boolean;
  files: WeightsFileReport[];
  overall: IntegrityOverall;
  detail: string;
}

function unavailableReport(): WeightsIntegrityReport {
  return {
    available: false,
    files: [],
    overall: 'unavailable',
    detail: 'Weights cache is not readable here (no Cache API) — integrity cannot be checked in this environment.',
  };
}

/**
 * Verify the model's cached weights against hub metadata. Reads the
 * weights file(s) back from the 'transformers-cache' store, measures
 * real bytes, computes a real SHA-256, and compares both to the hub.
 * Never throws: every failure mode becomes a report. When expected
 * metadata is null (hub unreachable), the bytes + hash are still
 * reported, but the verdict is 'unverified' — an uncompared hash
 * proves nothing.
 */
export async function verifyCachedWeights(
  modelId: string,
  expected: HubWeightsFile[] | null,
): Promise<WeightsIntegrityReport> {
  try {
    if (typeof caches === 'undefined') return unavailableReport();
    const cache = await caches.open('transformers-cache');
    const keys = await cache.keys();
    const files = WEIGHTS_FILES[modelId] ?? [];
    if (files.length === 0) {
      return {
        available: true,
        files: [],
        overall: 'unverified',
        detail: `No known weights file for ${modelId} — integrity unverified.`,
      };
    }
    const reports: WeightsFileReport[] = [];
    for (const file of files) {
      const expectedFile = expected?.find((e) => e.file === file) ?? null;
      const req = keys.find(
        (r) => r.url.includes(modelId) && r.url.includes(file),
      );
      if (!req) {
        reports.push({
          file,
          found: false,
          cachedBytes: null,
          sha256: null,
          expectedBytes: expectedFile?.sizeBytes ?? null,
          expectedSha256: expectedFile?.sha256 ?? null,
          sizeMatches: null,
          shaMatches: null,
        });
        continue;
      }
      const resp = await cache.match(req);
      if (!resp) {
        reports.push({
          file,
          found: false,
          cachedBytes: null,
          sha256: null,
          expectedBytes: expectedFile?.sizeBytes ?? null,
          expectedSha256: expectedFile?.sha256 ?? null,
          sizeMatches: null,
          shaMatches: null,
        });
        continue;
      }
      const buf = new Uint8Array(await resp.arrayBuffer());
      const sha = await sha256Hex(buf);
      reports.push({
        file,
        found: true,
        cachedBytes: buf.byteLength,
        sha256: sha,
        expectedBytes: expectedFile?.sizeBytes ?? null,
        expectedSha256: expectedFile?.sha256 ?? null,
        sizeMatches:
          expectedFile === null ? null : buf.byteLength === expectedFile.sizeBytes,
        shaMatches:
          expectedFile?.sha256 === null || expectedFile?.sha256 === undefined || sha === null
            ? null
            : sha === expectedFile.sha256,
      });
    }
    if (reports.some((r) => !r.found)) {
      const missing = reports.filter((r) => !r.found).map((r) => r.file);
      return {
        available: true,
        files: reports,
        overall: 'unverified',
        detail: `Weights not fully cached: missing ${missing.join(', ')} — integrity unverified.`,
      };
    }
    if (reports.some((r) => r.sizeMatches === false || r.shaMatches === false)) {
      const bad = reports.filter((r) => r.sizeMatches === false || r.shaMatches === false);
      return {
        available: true,
        files: reports,
        overall: 'mismatch',
        detail: `Weights mismatch hub metadata: ${bad.map((r) => `${r.file} (${formatBytes(r.cachedBytes ?? 0)} cached vs ${r.expectedBytes !== null ? formatBytes(r.expectedBytes) : 'unknown'} expected${r.shaMatches === false ? ', SHA differs' : ''})`).join('; ')}.`,
      };
    }
    if (reports.some((r) => r.shaMatches === null || r.sizeMatches === null)) {
      return {
        available: true,
        files: reports,
        overall: 'unverified',
        detail: `Weights present (${reports.map((r) => `${r.file.split('/').pop()} ${formatBytes(r.cachedBytes ?? 0)}${r.sha256 ? `, SHA-256 ${r.sha256.slice(0, 12)}…` : ''}`).join('; ')}) but hub metadata was unreachable — size/SHA reported, not verified.`,
      };
    }
    return {
      available: true,
      files: reports,
      overall: 'verified',
      detail: `Weights verified against hub metadata: ${reports.map((r) => `${r.file.split('/').pop()} ${formatBytes(r.cachedBytes ?? 0)}, SHA-256 ${r.sha256?.slice(0, 12)}… matches`).join('; ')}.`,
    };
  } catch (err) {
    return {
      available: false,
      files: [],
      overall: 'unavailable',
      detail: `Integrity check failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
