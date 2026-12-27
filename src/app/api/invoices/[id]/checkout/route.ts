import { NextResponse } from 'next/server';
import { getServiceDb } from '@/lib/db/db';
import { invoices, invoiceLines } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { getStripeSessionUrl } from '@/lib/stripe';
import { getInvoiceEffectiveAmount } from '@/lib/utils/invoice-amount';
import { parseUuidParam } from '@/lib/utils/ids';
import { withRateLimit } from '@/lib/api/rate-limit';

const NON_PAYABLE_STATUSES = new Set(['draft', 'cancelled', 'canceled', 'void', 'storno']);

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withRateLimit(req, () => createCheckout(params));
}

async function createCheckout(params: Promise<{ id: string }>) {
  try {
    const { id: invoiceIdParam } = await params;
    const invoiceId = parseUuidParam(invoiceIdParam);
    if (!invoiceId) {
      return new NextResponse('Invalid Invoice ID', { status: 400 });
    }

    const serviceDb = getServiceDb();
    const [invoice] = await serviceDb
      .select()
      .from(invoices)
      .where(eq(invoices.id, invoiceId))
      .limit(1);

    if (!invoice || NON_PAYABLE_STATUSES.has(String(invoice.status || '').toLowerCase())) {
      return new NextResponse('Invoice not found', { status: 404 });
    }

    if (invoice.status === 'paid' || invoice.status === 'платена') {
      return new NextResponse('Invoice is already paid', { status: 400 });
    }

    const lines = await serviceDb
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, invoiceId))
      .catch(() => []);
    const amount = getInvoiceEffectiveAmount(invoice, lines);

    if (amount <= 0) {
      return new NextResponse('Invoice amount must be greater than 0', { status: 400 });
    }

    const { url, id } = await getStripeSessionUrl(
      invoiceId,
      amount,
      'eur',
      undefined,
      invoice.invoiceNumber || invoiceId,
    );

    await serviceDb
      .update(invoices)
      .set({
        stripePaymentIntentId: id,
        paymentUrl: url,
        totalAmount: amount.toFixed(2),
      })
      .where(eq(invoices.id, invoiceId));

    return NextResponse.json({ url });
  } catch (error: unknown) {
    console.error('[STRIPE_CHECKOUT_ERROR]', error);
    return new NextResponse('Internal Error', { status: 500 });
  }
}
