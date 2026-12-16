import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../middleware/errorHandler.js';

export function normalizeSupabaseOrigin(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.origin;
  } catch {
    return trimmed.replace(/\/(rest|storage)\/v1.*$/i, '').replace(/\/+$/, '');
  }
}

export function encodeStoragePath(objectPath) {
  return String(objectPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function guessContentType(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.pdf':
      return 'application/pdf';
    case '.csv':
      return 'text/csv; charset=utf-8';
    case '.xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case '.sqlite':
    case '.db':
      return 'application/vnd.sqlite3';
    default:
      return 'application/octet-stream';
  }
}

export function createSupabaseStorageService({ config, logger = null, fetchImpl = null }) {
  const supabaseUrl = normalizeSupabaseOrigin(config?.supabaseUrl);
  const supabaseSecretKey = String(config?.supabaseSecretKey || '').trim();
  const isProduction = Boolean(config?.isProduction);
  const localBucketRoot = path.join(config?.uploadDir || path.resolve(process.cwd(), 'data', 'uploads'), '_local_buckets');

  function getFetch() {
    return fetchImpl || globalThis.fetch;
  }

  function isConfigured() {
    return Boolean(supabaseUrl && supabaseSecretKey);
  }

  function assertConfiguredInProduction() {
    if (isProduction && !isConfigured()) {
      throw new AppError(
        503,
        'STORAGE_NOT_CONFIGURED',
        'Supabase Storage is not configured in production (SUPABASE_URL and SUPABASE_SECRET_KEY are required).'
      );
    }
  }

  function resolveLocalPath(bucket, objectPath) {
    const safeRel = String(objectPath || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter((s) => s && s !== '.' && s !== '..')
      .join('/');
    return path.join(localBucketRoot, String(bucket || 'default'), safeRel);
  }

  async function uploadObject({ bucket, objectPath, buffer, contentType = '' }) {
    assertConfiguredInProduction();
    const cleanPath = String(objectPath || '').replace(/^\/+/, '');
    const resolvedType = contentType || guessContentType(cleanPath);

    if (!isConfigured()) {
      const target = resolveLocalPath(bucket, cleanPath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buffer);
      return {
        mode: 'local',
        bucket,
        objectPath: cleanPath,
        sizeBytes: buffer.length,
        contentType: resolvedType,
      };
    }

    const encodedPath = encodeStoragePath(cleanPath);
    const url = `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`;
    let res;
    try {
      res = await getFetch()(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${supabaseSecretKey}`,
          apikey: supabaseSecretKey,
          'Content-Type': resolvedType,
          'x-upsert': 'true',
        },
        body: buffer,
      });
    } catch (err) {
      logger?.error('Supabase Storage upload network error', { bucket, objectPath: cleanPath, message: err.message });
      throw new AppError(502, 'STORAGE_UNAVAILABLE', `Failed to reach Supabase Storage: ${err.message}`);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      logger?.error('Supabase Storage upload failed', { bucket, objectPath: cleanPath, status: res.status });
      throw new AppError(502, 'STORAGE_UPLOAD_FAILED', `Supabase Storage upload failed (${res.status}): ${errText || res.statusText}`);
    }

    return {
      mode: 'supabase',
      bucket,
      objectPath: cleanPath,
      sizeBytes: buffer.length,
      contentType: resolvedType,
    };
  }

  async function downloadObject({ bucket, objectPath }) {
    assertConfiguredInProduction();
    const cleanPath = String(objectPath || '').replace(/^\/+/, '');

    if (!isConfigured()) {
      const target = resolveLocalPath(bucket, cleanPath);
      if (!fs.existsSync(target)) {
        throw new AppError(404, 'NOT_FOUND', 'Stored file not found.');
      }
      return {
        mode: 'local',
        buffer: fs.readFileSync(target),
        contentType: guessContentType(cleanPath),
      };
    }

    const encodedPath = encodeStoragePath(cleanPath);
    const url = `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`;
    let res;
    try {
      res = await getFetch()(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${supabaseSecretKey}`,
          apikey: supabaseSecretKey,
        },
      });
    } catch (err) {
      logger?.error('Supabase Storage download network error', { bucket, objectPath: cleanPath, message: err.message });
      throw new AppError(502, 'STORAGE_UNAVAILABLE', `Failed to reach Supabase Storage: ${err.message}`);
    }

    if (res.status === 404 || res.status === 400) {
      throw new AppError(404, 'NOT_FOUND', 'Stored file not found in Supabase Storage.');
    }
    if (!res.ok) {
      logger?.error('Supabase Storage download failed', { bucket, objectPath: cleanPath, status: res.status });
      throw new AppError(502, 'STORAGE_DOWNLOAD_FAILED', `Supabase Storage download failed (${res.status}).`);
    }

    const arrayBuf = await res.arrayBuffer();
    return {
      mode: 'supabase',
      buffer: Buffer.from(arrayBuf),
      contentType: res.headers.get('content-type') || guessContentType(cleanPath),
    };
  }

  return {
    isConfigured,
    uploadObject,
    downloadObject,
  };
}
