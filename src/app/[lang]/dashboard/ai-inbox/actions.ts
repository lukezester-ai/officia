"use server";

import { db } from "@/lib/db/db";
import { aiInboxItems } from "@/lib/db/schema/ai_inbox";
import { and, desc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { recordWork, tenantActor } from "@/lib/work-queue";

export async function getInboxItems() {
  const { tenantId } = await tenantActor();
  return db
    .select()
    .from(aiInboxItems)
    .where(and(eq(aiInboxItems.tenantId, tenantId), eq(aiInboxItems.status, "open")))
    .orderBy(desc(aiInboxItems.createdAt));
}

export async function resolveInboxItem(id: string, resolution: "accepted" | "rejected" | "snoozed" | "resolved") {
  const { tenantId, userId } = await tenantActor();
  const [row] = await db
    .update(aiInboxItems)
    .set({ status: resolution, updatedAt: new Date() })
    .where(and(eq(aiInboxItems.id, id), eq(aiInboxItems.tenantId, tenantId)))
    .returning({
      id: aiInboxItems.id,
      title: aiInboxItems.title,
      sourceType: aiInboxItems.sourceType,
      sourceId: aiInboxItems.sourceId,
    });
  if (!row) return { success: false as const, error: "Записът не е намерен." };

  await recordWork({
    tenantId,
    userId,
    action: `inbox_${resolution}`,
    entityType: "ai_inbox",
    entityId: row.id,
    details: row.title || undefined,
  });
  revalidatePath("/", "layout");
  return { success: true as const, sourceType: row.sourceType, sourceId: row.sourceId };
}
