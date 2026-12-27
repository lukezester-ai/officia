import { randomUUID } from 'crypto';
import path from 'path';
import {
  readPrivateFile,
  resolveSafeLocalPath,
  storePrivateFile,
} from '@/lib/storage/private-files';

export const ARCHIVE_FILES_ROOT = path.join(process.cwd(), 'data', 'archive-files');

const ALLOWED = new Set(['pdf', 'png', 'jpg', 'jpeg', 'doc', 'docx', 'txt']);

export function archiveFileExtension(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return ALLOWED.has(ext) ? ext : null;
}

export function resolveArchiveFile(relative: string) {
  return resolveSafeLocalPath(ARCHIVE_FILES_ROOT, relative);
}

export async function saveArchiveFile(tenantId: string, documentId: string, file: File) {
  const ext = archiveFileExtension(file.name);
  if (!ext) throw new Error('Файлът е PDF, Word, текст или снимка.');
  if (file.size <= 0 || file.size > 5 * 1024 * 1024) throw new Error('Файлът е до 5 MB.');
  const safe = path.basename(file.name).replace(/[^\w.\-\u0400-\u04FF ]+/g, '').slice(0, 80) || `file.${ext}`;
  const relativePath = path.posix.join(tenantId, documentId, `${randomUUID()}-${safe}`);
  const stored = await storePrivateFile({
    namespace: 'archives',
    relativePath,
    localRoot: ARCHIVE_FILES_ROOT,
    file,
  });
  return { relative: stored, downloadName: safe };
}

export async function readArchiveFile(storedPath: string) {
  return readPrivateFile(storedPath, ARCHIVE_FILES_ROOT);
}

export function archiveFileLabel(fileUrl: string | null | undefined) {
  if (!fileUrl) return null;
  const base = fileUrl.split('/').pop() || '';
  return base.replace(/^[0-9a-f-]{36}-/i, '') || base;
}
