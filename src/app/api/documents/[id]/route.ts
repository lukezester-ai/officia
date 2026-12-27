import { readFile } from 'fs/promises';
import path from 'path';
import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { requireTenant } from '@/lib/auth/get-tenant';
import { archiveFileLabel, resolveArchiveFile } from '@/lib/documents/files';
import { db } from '@/lib/db/db';
import { documents } from '@/lib/db/schema/documents';
import { parseUuidParam } from '@/lib/utils/ids';

function contentDispositionHeader(filename: string): string {
  const base = path.basename(filename).replace(/[\r\n"]/g, '') || 'document';
  const asciiFallback = base.replace(/[^\x20-\x7E]/g, '_') || 'document';
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(base)}`;
}

export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  let tenantId: string;
  try {
    ({ tenantId } = await requireTenant());
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '';
    return new NextResponse('Unauthorized', { status: message === 'Not authenticated' ? 401 : 403 });
  }

  const params = await props.params;
  const id = parseUuidParam(params.id);
  if (!id) return new NextResponse('Невалиден адрес', { status: 400 });

  const [doc] = await db.select().from(documents).where(and(
    eq(documents.id, id),
    eq(documents.tenantId, tenantId),
  )).limit(1);
  if (!doc?.fileUrl) return new NextResponse('Файлът липсва', { status: 404 });

  try {
    const bytes = await readFile(resolveArchiveFile(doc.fileUrl));
    const name = archiveFileLabel(doc.fileUrl) || 'document';
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': contentDispositionHeader(name),
      },
    });
  } catch (error) {
    console.error('[archive-file-download]', error);
    return new NextResponse('Файлът липсва', { status: 404 });
  }
}
