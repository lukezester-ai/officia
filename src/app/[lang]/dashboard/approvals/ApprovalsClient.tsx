'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { CheckCircle, Clock, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { decidePendingApproval } from './actions';
import { workItemHref } from '@/lib/work-queue-links';

type ApprovalRow = {
  id: string;
  entityType: string;
  entityId: string;
  note?: string | null;
  createdAt?: Date | string | null;
};

export default function ApprovalsClient({ initialItems }: { initialItems: ApprovalRow[] }) {
  const params = useParams<{ lang: string }>();
  const lang = params?.lang || 'bg';
  const [items, setItems] = useState(initialItems);
  const [busy, setBusy] = useState<string | null>(null);

  async function decide(id: string, status: 'approved' | 'rejected') {
    setBusy(id);
    const res = await decidePendingApproval(id, status);
    setBusy(null);
    if (!res.success) {
      toast.error(res.error || 'Решението не беше записано.');
      return;
    }
    setItems((current) => current.filter((row) => row.id !== id));
    toast.success(status === 'approved' ? 'Одобрено.' : 'Отхвърлено.');
  }

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-6 py-16 text-center">
        <CheckCircle className="mx-auto mb-3 text-emerald-400" size={36} />
        <h2 className="text-lg font-semibold text-white">Няма чакащи одобрения</h2>
        <p className="mt-1 text-sm text-zinc-500">Новите заявки от фактури и входящи записи ще се появят тук.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((item) => (
        <div key={item.id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-white">
                {item.entityType === 'invoice' ? 'Фактура' : item.entityType} за одобрение
              </p>
              {item.note ? <p className="mt-1 text-sm text-zinc-400">{item.note}</p> : null}
              <p className="mt-2 flex items-center gap-1 text-xs text-zinc-500">
                <Clock size={12} />
                {item.createdAt ? new Date(item.createdAt).toLocaleString('bg-BG') : ''}
              </p>
              <Link href={workItemHref(lang, item.entityType, item.entityId)} className="mt-2 inline-block text-xs text-violet-300 hover:text-violet-200">
                Отвори записа
              </Link>
            </div>
            <div className="flex gap-2">
              <button
                disabled={busy === item.id}
                onClick={() => decide(item.id, 'approved')}
                className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                Одобри
              </button>
              <button
                disabled={busy === item.id}
                onClick={() => decide(item.id, 'rejected')}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-200 hover:bg-white/5 disabled:opacity-50"
              >
                <XCircle size={14} /> Отхвърли
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
