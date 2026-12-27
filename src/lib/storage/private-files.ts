import { get, put } from '@vercel/blob';
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';

const BLOB_PREFIX = 'blob:';

export function isBlobStorageConfigured(): boolean {
  return Boolean(
    process.env.BLOB_READ_WRITE_TOKEN?.trim() ||
    process.env.BLOB_STORE_ID?.trim(),
  );
}

export function isBlobReference(storedPath: string | null | undefined): boolean {
  if (!storedPath) return false;
  return storedPath.startsWith(BLOB_PREFIX) || storedPath.startsWith('https://');
}

export function resolveSafeLocalPath(rootDir: string, relative: string): string {
  if (!relative || relative.includes('..') || path.isAbsolute(relative)) {
    throw new Error('bad path');
  }
  const root = path.resolve(rootDir);
  const full = path.resolve(root, relative);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error('bad path');
  }
  return full;
}

export async function storePrivateFile(opts: {
  namespace: 'contracts' | 'archives';
  relativePath: string;
  localRoot: string;
  file: File;
}): Promise<string> {
  const buffer = Buffer.from(await opts.file.arrayBuffer());

  if (isBlobStorageConfigured()) {
    const pathname = `${opts.namespace}/${opts.relativePath}`;
    const uploaded = await put(pathname, buffer, {
      access: 'private',
      addRandomSuffix: false,
      contentType: opts.file.type || 'application/octet-stream',
    });
    return `${BLOB_PREFIX}${uploaded.pathname}`;
  }

  if (process.env.VERCEL === '1') {
    throw new Error('Vercel Blob storage is not configured (missing BLOB_READ_WRITE_TOKEN / BLOB_STORE_ID).');
  }

  const full = resolveSafeLocalPath(opts.localRoot, opts.relativePath);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, buffer);
  return opts.relativePath;
}

export async function readPrivateFile(
  storedPath: string,
  localRoot: string,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (isBlobReference(storedPath)) {
    const target = storedPath.startsWith(BLOB_PREFIX)
      ? storedPath.slice(BLOB_PREFIX.length)
      : storedPath;
    const result = await get(target, { access: 'private' });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new Error('Blob file not found');
    }
    const arrayBuffer = await new Response(result.stream).arrayBuffer();
    return {
      bytes: new Uint8Array(arrayBuffer),
      contentType: result.blob.contentType || 'application/octet-stream',
    };
  }

  const bytes = await readFile(resolveSafeLocalPath(localRoot, storedPath));
  return {
    bytes: new Uint8Array(bytes),
    contentType: 'application/octet-stream',
  };
}
