import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getServiceDb } from '@/lib/db/db';
import { invoices, tenants } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { isUuid } from '@/lib/utils/ids';
import { isPlanId } from '@/lib/billing/entitlements';

const stripeSecretKey = process.env.STRIPE_SECRET_KEY || 'sk_test_placeholder';

const stripe = new Stripe(stripeSecretKey, {
  apiVersion: '2026-05-27.dahlia' as any,
});

export async function POST(req: Request) {
  const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim() || '';
  if (!stripeWebhookSecret) {
    console.error('[stripe-webhook] STRIPE_WEBHOOK_SECRET is not configured');
    return new NextResponse('Webhook secret not configured', { status: 503 });
  }

  const signature = req.headers.get('stripe-signature');
  if (!signature) {
    return new NextResponse('Missing stripe-signature header', { status: 400 });
  }

  const body = await req.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, stripeWebhookSecret);
  } catch (err: any) {
    console.error('Webhook signature verification failed.', err?.message);
    return new NextResponse('Webhook signature verification failed', { status: 400 });
  }

  const serviceDb = getServiceDb();

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.payment_status !== 'paid') {
      return new NextResponse('OK', { status: 200 });
    }

    const invoiceIdStr = session.metadata?.invoiceId;
    const paymentRef =
      typeof session.payment_intent === 'string' ? session.payment_intent : session.id;

    if (invoiceIdStr && isUuid(invoiceIdStr)) {
      await serviceDb
        .update(invoices)
        .set({
          status: 'paid',
          stripePaymentIntentId: paymentRef,
        })
        .where(eq(invoices.id, invoiceIdStr));
    } else if (!invoiceIdStr) {
      // Idempotency check by Stripe payment reference
      const [existing] = await serviceDb
        .select({ id: invoices.id })
        .from(invoices)
        .where(eq(invoices.stripePaymentIntentId, paymentRef))
        .limit(1);

      if (!existing) {
        const amount = session.amount_total
          ? (session.amount_total / 100).toFixed(2)
          : session.metadata?.billing === 'annual'
            ? '290.00'
            : '29.00';
        const newInvoiceNumber = `SUB-${Date.now().toString().slice(-6)}`;

        await serviceDb.insert(invoices).values({
          tenantId: isUuid(session.metadata?.tenantId) ? session.metadata?.tenantId : null,
          userId: isUuid(session.metadata?.userId) ? session.metadata?.userId : null,
          invoiceNumber: newInvoiceNumber,
          type: 'sale',
          clientName: session.customer_details?.name || session.customer_details?.email || 'Абонат Officia ERP',
          clientAddress: session.customer_details?.address?.line1 || 'България',
          issueDate: new Date().toISOString().slice(0, 10),
          dueDate: new Date().toISOString().slice(0, 10),
          status: 'paid',
          notes: `Автоматично издадена фактура при онлайн плащане на абонаментен план: ${session.metadata?.plan || 'PRO'} (${session.metadata?.billing || 'monthly'})`,
          subtotal: amount,
          totalAmount: amount,
          amount,
          stripePaymentIntentId: paymentRef,
          items: [
            {
              description: `Абонаментен план Officia (${session.metadata?.plan || 'PRO'} - ${session.metadata?.billing || 'monthly'})`,
              quantity: 1,
              unitPrice: amount,
              total: amount,
            },
          ],
        } as any);
      }
    }

    const paidPlan = session.metadata?.plan;
    const paidTenantId = session.metadata?.tenantId;
    if (isPlanId(paidPlan) && paidPlan !== 'starter' && isUuid(paidTenantId)) {
      await serviceDb
        .update(tenants)
        .set({
          plan: paidPlan,
          subscriptionStatus: 'active',
        })
        .where(eq(tenants.id, paidTenantId));
    }
  } else if (event.type === 'invoice.paid') {
    const stripeInvoice = event.data.object as Stripe.Invoice;
    const invoiceIdStr = stripeInvoice.metadata?.invoiceId;

    if (invoiceIdStr && isUuid(invoiceIdStr)) {
      await serviceDb
        .update(invoices)
        .set({ status: 'paid' })
        .where(eq(invoices.id, invoiceIdStr));
    } else if (stripeInvoice.billing_reason === 'subscription_cycle') {
      const paymentRef = stripeInvoice.id;
      const [existing] = await serviceDb
        .select({ id: invoices.id })
        .from(invoices)
        .where(eq(invoices.stripePaymentIntentId, paymentRef))
        .limit(1);

      if (!existing) {
        const subMeta = (stripeInvoice as any)?.parent?.subscription_details?.metadata
          ?? stripeInvoice.metadata
          ?? {};
        const tenantId = isUuid(subMeta.tenantId) ? subMeta.tenantId : null;
        const amount = (stripeInvoice.amount_paid / 100).toFixed(2);
        const newInvoiceNumber = `SUB-${Date.now().toString().slice(-6)}`;

        await serviceDb.insert(invoices).values({
          tenantId,
          invoiceNumber: newInvoiceNumber,
          type: 'sale',
          clientName: stripeInvoice.customer_name || stripeInvoice.customer_email || 'Абонат Officia ERP',
          issueDate: new Date().toISOString().slice(0, 10),
          dueDate: new Date().toISOString().slice(0, 10),
          status: 'paid',
          notes: `Автоматична фактура за подновяване на абонамент: ${stripeInvoice.number || newInvoiceNumber}`,
          subtotal: amount,
          totalAmount: amount,
          amount,
          stripePaymentIntentId: paymentRef,
          items: [
            {
              description: `Периодичен абонамент Officia ERP (${new Date().toLocaleDateString('bg-BG', { month: 'long', year: 'numeric' })})`,
              quantity: 1,
              unitPrice: amount,
              total: amount,
            },
          ],
        } as any);
      }
    }
  } else if (event.type === 'customer.subscription.deleted') {
    const subscription = event.data.object as Stripe.Subscription;
    const tenantId = subscription.metadata?.tenantId;
    if (isUuid(tenantId)) {
      await serviceDb
        .update(tenants)
        .set({
          plan: 'starter',
          subscriptionStatus: 'canceled',
        })
        .where(eq(tenants.id, tenantId));
    }
  } else if (event.type === 'invoice.payment_failed') {
    const stripeInvoice = event.data.object as Stripe.Invoice;
    const subMeta = (stripeInvoice as any)?.parent?.subscription_details?.metadata
      ?? stripeInvoice.metadata
      ?? {};
    const tenantId = subMeta.tenantId;
    if (isUuid(tenantId)) {
      await serviceDb
        .update(tenants)
        .set({ subscriptionStatus: 'past_due' })
        .where(eq(tenants.id, tenantId));
    }
  }

  return new NextResponse('OK', { status: 200 });
}
