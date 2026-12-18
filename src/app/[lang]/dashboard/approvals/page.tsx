import ApprovalsClient from './ApprovalsClient';
import { getPendingApprovals } from './actions';

export default async function ApprovalsPage() {
  const items = await getPendingApprovals();
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Одобрения</h1>
        <p className="mt-1 text-sm text-zinc-400">Човек решава преди записът да се счита за приключен.</p>
      </div>
      <ApprovalsClient initialItems={items} />
    </div>
  );
}
