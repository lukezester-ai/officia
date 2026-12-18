import InboxClient from "./InboxClient";

export default function AIInboxPage() {
  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-8">
        <h1 className="mb-2 text-2xl font-bold text-white">Входящи записи</h1>
        <p className="text-zinc-400">
          Аномалии, дубликати и липсващи данни. Проверката се записва в лентата с действия.
        </p>
      </div>
      <InboxClient />
    </div>
  );
}
