import crypto from 'node:crypto';
import { Webhook } from 'svix';
import { headers } from 'next/headers';
import { WebhookEvent, clerkClient } from '@clerk/nextjs/server';
import { getServiceDb } from '@/lib/db/db';
import { users, tenants, tenantInvites } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { isPlanId, rulesFor, trialEndsFrom } from '@/lib/billing/entitlements';

export async function POST(req: Request) {
  const secret = process.env.CLERK_WEBHOOK_SECRET?.trim();
  if (!secret) {
    console.error('[clerk-webhook] CLERK_WEBHOOK_SECRET is not configured');
    return new Response('Webhook secret not configured', { status: 503 });
  }

  const headersList = await headers();
  const svixId = headersList.get('svix-id');
  const svixTimestamp = headersList.get('svix-timestamp');
  const svixSignature = headersList.get('svix-signature');

  if (!svixId || !svixTimestamp || !svixSignature) {
    return new Response('Missing Svix headers', { status: 400 });
  }

  const rawBody = await req.text();
  const wh = new Webhook(secret);
  let evt: WebhookEvent;

  try {
    evt = wh.verify(rawBody, {
      'svix-id': svixId,
      'svix-timestamp': svixTimestamp,
      'svix-signature': svixSignature,
    }) as WebhookEvent;
  } catch {
    return new Response('Webhook verification failed', { status: 400 });
  }

  if (evt.type === 'user.created') {
    const { id, email_addresses, primary_email_address_id, first_name, last_name } = evt.data;
    const serviceDb = getServiceDb();

    // Idempotency: if user was already provisioned on first sign-in, skip creating a duplicate tenant.
    const [existingUser] = await serviceDb
      .select({ tenantId: users.tenantId })
      .from(users)
      .where(eq(users.clerkId, id))
      .limit(1);
    if (existingUser?.tenantId) {
      return new Response('OK', { status: 200 });
    }

    const email =
      email_addresses?.find((item) => item.id === primary_email_address_id)?.email_address ??
      email_addresses?.[0]?.email_address;
    if (!email) {
      return new Response('OK', { status: 200 });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const [invite] = await serviceDb
      .select()
      .from(tenantInvites)
      .where(eq(tenantInvites.email, normalizedEmail))
      .limit(1);

    let tenantId: string | undefined = invite?.tenantId;
    if (invite) {
      const seats = await serviceDb.select({ id: users.id }).from(users).where(eq(users.tenantId, invite.tenantId));
      const pending = await serviceDb.select({ id: tenantInvites.id }).from(tenantInvites).where(eq(tenantInvites.tenantId, invite.tenantId));
      const occupied = seats.length + pending.filter((row) => row.id !== invite.id).length;
      const [company] = await serviceDb.select({ plan: tenants.plan }).from(tenants).where(eq(tenants.id, invite.tenantId)).limit(1);
      const plan = isPlanId(company?.plan) ? company.plan : 'starter';
      const cap = rulesFor(plan).limits.users;
      if (cap != null && occupied >= cap) {
        return new Response('OK', { status: 200 });
      }
      await serviceDb.delete(tenantInvites).where(eq(tenantInvites.id, invite.id));
    } else {
      const newTenantId = crypto.randomUUID();
      await serviceDb.insert(tenants).values({
        id: newTenantId,
        name: `${first_name || ''} ${last_name || ''} - фирма`.trim() || 'Нова Фирма',
        plan: 'starter',
        subscriptionStatus: 'trialing',
        trialEndsAt: trialEndsFrom(new Date()),
      });
      tenantId = newTenantId;
    }

    if (!tenantId) return new Response('OK', { status: 200 });

    await serviceDb
      .insert(users)
      .values({
        clerkId: id,
        email,
        name: `${first_name || ''} ${last_name || ''}`.trim() || normalizedEmail,
        tenantId,
      })
      .onConflictDoNothing({ target: users.clerkId });

    const client = await clerkClient();
    await client.users.updateUser(id, {
      publicMetadata: { tenantId },
    });
  }

  return new Response('OK', { status: 200 });
}
