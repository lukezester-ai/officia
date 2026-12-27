import { randomUUID } from 'crypto';
import path from 'path';
import { isUuid } from '@/lib/utils/ids';
import {
  readPrivateFile,
  resolveSafeLocalPath,
  storePrivateFile,
} from '@/lib/storage/private-files';

export const CONTRACT_FILES_ROOT = path.join(process.cwd(), 'data', 'contract-files');

const ALLOWED = new Set(['pdf', 'png', 'jpg', 'jpeg', 'doc', 'docx', 'txt']);

export function contractFileExtension(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return ALLOWED.has(ext) ? ext : null;
}

export function resolveContractFile(relative: string) {
  return resolveSafeLocalPath(CONTRACT_FILES_ROOT, relative);
}

export async function saveContractFile(tenantId: string, contractId: string, file: File) {
  if (!isUuid(tenantId) || !isUuid(contractId)) {
    throw new Error('Договорът не е от този акаунт.');
  }
  const ext = contractFileExtension(file.name);
  if (!ext) throw new Error('Файлът е PDF, Word, текст или снимка.');
  if (file.size <= 0 || file.size > 5 * 1024 * 1024) throw new Error('Файлът е до 5 MB.');
  const safe = path.basename(file.name).replace(/[^\w.\-\u0400-\u04FF ]+/g, '').slice(0, 80) || `file.${ext}`;
  const relativePath = path.posix.join(tenantId, contractId, `${randomUUID()}-${safe}`);
  const stored = await storePrivateFile({
    namespace: 'contracts',
    relativePath,
    localRoot: CONTRACT_FILES_ROOT,
    file,
  });
  return { relative: stored, downloadName: safe };
}

export async function readContractFile(storedPath: string) {
  return readPrivateFile(storedPath, CONTRACT_FILES_ROOT);
}

export function contractFileLabel(contentUrl: string | null | undefined) {
  if (!contentUrl) return null;
  const base = contentUrl.split('/').pop() || '';
  return base.replace(/^[0-9a-f-]{36}-/i, '') || base;
}
