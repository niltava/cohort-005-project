import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import {
  KnockFeedProvider,
  KnockProvider,
  NotificationCell,
  NotificationFeed,
  useKnockFeed,
  useNotificationStore,
} from "@knocklabs/react";
import "@knocklabs/react/dist/index.css";
import { Inbox } from "lucide-react";
import type { FeedItem } from "@knocklabs/client";
import type { KnockClientConfig } from "~/lib/notifications.server";

// The Notification Feed rail: a persistent right-hand column on every
// logged-in page. Knock's components need the browser, so nothing renders until
// after mount. The provider is keyed by user ID so a DevUI user switch
// remounts the whole feed. With no config (no Knock keys, or logged out) the
// rail is absent and the page renders as before.

export function NotificationFeedRail({
  config,
  userId,
  children,
}: {
  config: KnockClientConfig | null;
  userId: number | null;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted || !config || !userId) return <>{children}</>;

  return (
    <KnockProvider
      key={userId}
      apiKey={config.publicKey}
      user={{ id: String(userId) }}
      userToken={config.userToken}
    >
      <KnockFeedProvider feedId={config.feedChannelId}>
        {children}
        <Rail />
      </KnockFeedProvider>
    </KnockProvider>
  );
}

function Rail() {
  const { feedClient } = useKnockFeed();
  const store = useNotificationStore(feedClient);
  const navigate = useNavigate();
  const unread = store.metadata?.unread_count ?? 0;

  function open(item: FeedItem) {
    feedClient.markAsRead(item);
    const target = typeof item.data?.url === "string" ? item.data.url : null;
    if (!target) return;
    const url = new URL(target, window.location.origin);
    if (url.origin === window.location.origin) {
      navigate(url.pathname + url.search + url.hash);
    } else {
      window.location.assign(url.href);
    }
  }

  return (
    <aside className="hidden h-screen w-80 shrink-0 flex-col border-l bg-card lg:flex">
      <div className="flex h-14 items-center justify-between border-b px-4">
        <span className="font-semibold">
          Notifications
          {unread > 0 && (
            <span className="ml-2 rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
              {unread}
            </span>
          )}
        </span>
        <button
          type="button"
          disabled={unread === 0}
          onClick={() => feedClient.markAllAsRead()}
          className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
        >
          Mark all as read
        </button>
      </div>
      <div className="flex-1 overflow-hidden">
        <NotificationFeed
          EmptyComponent={<EmptyState />}
          renderHeader={() => null}
          renderItem={({ item }) => (
            <NotificationCell
              key={item.id}
              item={item}
              onItemClick={open}
              archiveButton={<></>}
            />
          )}
        />
      </div>
    </aside>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-muted-foreground">
      <Inbox className="size-8" />
      <div className="font-medium">No notifications yet</div>
      <div className="text-sm">
        When something happens that concerns you, it shows up here.
      </div>
    </div>
  );
}
