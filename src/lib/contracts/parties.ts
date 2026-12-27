import { db } from '@/lib/db/db';
import { contractParties, contracts } from '@/lib/db/schema/contracts';
import { eq, and } from 'drizzle-orm';
import { requireTenant } from '@/lib/auth/get-tenant';
import { isUuid } from '@/lib/utils/ids';

export interface AddPartyInput {
  partyName: string;
  partyRole?: string;
  contactEmail?: string;
}

export async function addParty(contractId: string, input: AddPartyInput) {
  if (!isUuid(contractId)) {
    throw new Error('Договорът не е от този акаунт.');
  }
  const { tenantId } = await requireTenant();

  const [owned] = await db
    .select({ id: contracts.id })
    .from(contracts)
    .where(and(eq(contracts.id, contractId), eq(contracts.tenantId, tenantId)))
    .limit(1);
  if (!owned) {
    throw new Error('Договорът не е от този акаунт.');
  }

  const [newParty] = await db.insert(contractParties)
    .values({
      tenantId,
      contractId,
      partyName: input.partyName,
      partyRole: input.partyRole,
      contactEmail: input.contactEmail,
    })
    .returning();

  return newParty;
}

export async function removeParty(partyId: string) {
  if (!isUuid(partyId)) return undefined;
  const { tenantId } = await requireTenant();

  const [deletedParty] = await db.delete(contractParties)
    .where(and(
      eq(contractParties.id, partyId),
      eq(contractParties.tenantId, tenantId),
    ))
    .returning();

  return deletedParty;
}

export async function getPartiesForContract(contractId: string) {
  if (!isUuid(contractId)) return [];
  const { tenantId } = await requireTenant();

  return db.select()
    .from(contractParties)
    .where(and(
      eq(contractParties.contractId, contractId),
      eq(contractParties.tenantId, tenantId),
    ));
}
