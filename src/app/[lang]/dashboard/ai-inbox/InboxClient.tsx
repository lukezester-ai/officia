"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { getInboxItems, resolveInboxItem } from "./actions";
import { Loader2, AlertTriangle, CheckCircle, Clock, ArrowRight } from "lucide-react";
import { workItemHref } from "@/lib/work-queue-links";

type InboxItem = {
  id: string;
  title: string;
  description?: string | null;
  priority?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  createdAt?: Date | string | null;
};

export default function InboxClient() {
  const params = useParams<{ lang: string }>();
  const lang = params?.lang || "bg";
  const [items, setItems] = useState<InboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    loadItems();
  }, []);

  const loadItems = async () => {
    setLoading(true);
    try {
      const data = await getInboxItems();
      setItems(data);
    } catch (error) {
      console.error(error);
    }
    setLoading(false);
  };

  const handleResolve = async (id: string, resolution: "snoozed" | "resolved") => {
    setBusy(id);
    await resolveInboxItem(id, resolution);
    setBusy(null);
    loadItems();
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-zinc-400">
        <Loader2 className="mb-4 h-8 w-8 animate-spin text-violet-500" />
        <p>Зареждане на входящите записи...</p>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-6 py-16 text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/10">
          <CheckCircle className="text-emerald-400" size={32} />
        </div>
        <h2 className="text-xl font-bold text-white">Всичко е наред</h2>
        <p className="mt-1 text-zinc-500">Няма нови записи за преглед.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {items.map((item) => {
        const isCritical = item.priority === "critical";
        const isHigh = item.priority === "high";
        const href = workItemHref(lang, item.sourceType, item.sourceId);

        return (
          <div
            key={item.id}
            className={`rounded-2xl border p-6 ${
              isCritical
                ? "border-rose-500/30 bg-rose-500/10"
                : isHigh
                  ? "border-amber-500/30 bg-amber-500/10"
                  : "border-white/10 bg-white/[0.03]"
            }`}
          >
            <div className="flex items-start gap-4">
              <div className="mt-1">
                <AlertTriangle className={isCritical ? "text-rose-400" : isHigh ? "text-amber-400" : "text-violet-400"} size={22} />
              </div>
              <div className="flex-1">
                <div className="mb-2 flex items-start justify-between gap-3">
                  <h3 className="text-lg font-semibold text-white">{item.title}</h3>
                  <span className="flex items-center gap-1 text-xs text-zinc-500">
                    <Clock size={12} />
                    {item.createdAt ? new Date(item.createdAt).toLocaleDateString("bg-BG") : ""}
                  </span>
                </div>
                <p className="mb-4 text-sm text-zinc-400">{item.description}</p>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={href}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-4 py-2 text-sm text-zinc-200 hover:bg-white/5"
                  >
                    Отвори записа <ArrowRight size={14} />
                  </Link>
                  <button
                    disabled={busy === item.id}
                    onClick={() => handleResolve(item.id, "resolved")}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    Маркирай като проверено
                  </button>
                  <button
                    disabled={busy === item.id}
                    onClick={() => handleResolve(item.id, "snoozed")}
                    className="rounded-lg border border-white/10 px-4 py-2 text-sm text-zinc-300 hover:bg-white/5 disabled:opacity-50"
                  >
                    Отложи
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
