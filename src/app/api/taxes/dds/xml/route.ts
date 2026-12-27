import { NextRequest } from 'next/server';
import { TaxEngine } from '@/lib/accounting/tax-engine';
import { requireTenant } from '@/lib/auth/get-tenant';
import { isUuid } from '@/lib/utils/ids';

export async function GET(req: NextRequest) {
  try {
    const { tenantId } = await requireTenant();
    const { searchParams } = new URL(req.url);
    const declarationId = searchParams.get('id');

    if (!declarationId || !isUuid(declarationId)) {
      return new Response('Invalid or missing declaration ID', { status: 400 });
    }

    const xml = await TaxEngine.generateDDSXml(declarationId, tenantId);
    const safePrefix = declarationId.slice(0, 8).replace(/[^a-fA-F0-9]/g, '');

    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Disposition': `attachment; filename="DDS_${safePrefix}.xml"`,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'Not authenticated') {
      return new Response('Unauthorized', { status: 401 });
    }
    if (message === 'Декларацията не е намерена') {
      return new Response(message, { status: 404 });
    }
    console.error('[api/taxes/dds/xml]', error);
    return new Response('Internal server error', { status: 500 });
  }
}
