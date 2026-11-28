// PROTOTYPE (wayfinder: "Prototype the Notification feed in Cadence").
// Three structurally different homes for the Notification Feed, switchable via
// ?variant=A|B|C. Throwaway: lives on prototype/notification-feed, never merged.
//
//   A  Bell popover      : stock Knock bell + popover in the sidebar header
//   B  Full-page feed    : "Notifications" sidebar row (unread pill) swaps the
//                          main area for a grouped, tabbed feed page
//   C  Persistent rail   : always-visible right-hand column, no click to open
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router";
import {
  KnockFeedProvider,
  KnockProvider,
  NotificationCell,
  NotificationFeed,
  NotificationFeedPopover,
  NotificationIconButton,
  useKnockFeed,
  useNotificationStore,
} from "@knocklabs/react";
import "@knocklabs/react/dist/index.css";
import { Bell, ChevronLeft, ChevronRight, Inbox } from "lucide-react";
import type { KnockClientConfig } from "~/lib/knock.server";

const VARIANTS = [
  { key: "A", name: "Bell popover" },
  { key: "B", name: "Full-page feed" },
  { key: "C", name: "Persistent rail" },
] as const;
type VariantKey = (typeof VARIANTS)[number]["key"];

const STORAGE_KEY = "prototype-notification-variant";

function isVariant(v: string | null): v is VariantKey {
  return VARIANTS.some((x) => x.key === v);
}

// The URL param wins; localStorage keeps the choice across sidebar navigation
// (sidebar links drop the query string).
export function useVariant(): [VariantKey, (v: VariantKey) => void] {
  const [params, setParams] = useSearchParams();
  const [stored, setStored] = useState<VariantKey>("A");
  useEffect(() => {
    try {
      const s = localStorage.getItem(STORAGE_KEY);
      if (isVariant(s)) setStored(s);
    } catch {}
  }, []);
  const fromUrl = params.get("variant");
  const variant = isVariant(fromUrl) ? fromUrl : stored;
  function set(v: VariantKey) {
    setStored(v);
    try {
      localStorage.setItem(STORAGE_KEY, v);
    } catch {}
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("variant", v);
        return next;
      },
      { replace: true }
    );
  }
  return [variant, set];
}

// ── Provider ──────────────────────────────────────────────────────────────

const ReadyContext = createContext(false);

function FetchOnMount() {
  const { feedClient } = useKnockFeed();
  useEffect(() => {
    feedClient.fetch();
  }, [feedClient]);
  return null;
}

// Client-only: Knock's components need the browser. key={userId} remounts the
// whole feed when the DevUI switcher changes user.
export function PrototypeFeedProvider({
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
  if (!mounted || !config || !userId) {
    return <ReadyContext.Provider value={false}>{children}</ReadyContext.Provider>;
  }
  return (
    <ReadyContext.Provider value={true}>
      <KnockProvider
        key={userId}
        apiKey={config.publicKey}
        user={{ id: String(userId) }}
        userToken={config.userToken}
      >
        <KnockFeedProvider feedId={config.feedChannelId}>
          <FetchOnMount />
          {children}
        </KnockFeedProvider>
      </KnockProvider>
    </ReadyContext.Provider>
  );
}

function useUnread() {
  const { feedClient } = useKnockFeed();
  const store = useNotificationStore(feedClient);
  return { feedClient, store, unread: store.metadata?.unread_count ?? 0 };
}

// ── Variant A: bell + popover ─────────────────────────────────────────────

function BellPopover() {
  const { feedClient } = useKnockFeed();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <NotificationIconButton
        ref={buttonRef}
        badgeCountType="unread"
        onClick={() => setOpen((o) => !o)}
      />
      <NotificationFeedPopover
        buttonRef={buttonRef}
        isVisible={open}
        onOpen={() => feedClient.markAllAsSeen()}
        onClose={() => setOpen(false)}
        placement="bottom-start"
      />
    </>
  );
}

// ── Variant B: sidebar row + full page ────────────────────────────────────

function useFeedPageOpen(): [boolean, (open: boolean) => void] {
  const [params, setParams] = useSearchParams();
  const open = params.get("panel") === "notifications";
  function set(next: boolean) {
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (next) p.set("panel", "notifications");
        else p.delete("panel");
        return p;
      },
      { replace: true }
    );
  }
  return [open, set];
}

function NavRow() {
  const { unread } = useUnread();
  const [open, setOpen] = useFeedPageOpen();
  return (
    <button
      type="button"
      onClick={() => setOpen(!open)}
      className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
        open
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      }`}
    >
      <Bell className="size-4" />
      <span className="flex-1 text-left">Notifications</span>
      {unread > 0 && (
        <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
          {unread}
        </span>
      )}
    </button>
  );
}

function FeedPage() {
  const { feedClient, store, unread } = useUnread();
  const [tab, setTab] = useState<"all" | "unread">("all");
  const [, setOpen] = useFeedPageOpen();
  const items = (store.items ?? []).filter((i) => tab === "all" || !i.read_at);
  const today = new Date().toDateString();
  const groups = [
    { label: "Today", items: items.filter((i) => new Date(i.inserted_at).toDateString() === today) },
    { label: "Earlier", items: items.filter((i) => new Date(i.inserted_at).toDateString() !== today) },
  ].filter((g) => g.items.length > 0);

  return (
    <div className="mx-auto max-w-2xl p-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Notifications</h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={unread === 0}
            onClick={() => feedClient.markAllAsRead()}
            className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-40"
          >
            Mark all as read
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-md border px-3 py-1.5 text-sm"
          >
            Close
          </button>
        </div>
      </div>
      <div className="mb-4 flex gap-1 border-b">
        {(["all", "unread"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm capitalize ${
              tab === t ? "border-primary font-semibold" : "border-transparent text-muted-foreground"
            }`}
          >
            {t}
            {t === "unread" && unread > 0 ? ` (${unread})` : ""}
          </button>
        ))}
      </div>
      {groups.length === 0 ? (
        <EmptyState tab={tab} />
      ) : (
        groups.map((g) => (
          <section key={g.label} className="mb-6">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {g.label}
            </h2>
            <div className="overflow-hidden rounded-lg border">
              {g.items.map((item) => (
                <NotificationCell key={item.id} item={item} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

function EmptyState({ tab }: { tab: "all" | "unread" }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-16 text-center text-muted-foreground">
      <Inbox className="size-8" />
      <div className="font-medium">
        {tab === "unread" ? "You're all caught up" : "No notifications yet"}
      </div>
      <div className="text-sm">
        {tab === "unread"
          ? "Everything has been read."
          : "When something happens that concerns you, it shows up here."}
      </div>
    </div>
  );
}

// ── Variant C: persistent right rail ──────────────────────────────────────

function Rail() {
  const { unread } = useUnread();
  return (
    <aside className="flex h-screen w-80 shrink-0 flex-col border-l bg-card">
      <div className="flex h-14 items-center justify-between border-b px-4">
        <span className="font-semibold">Notifications</span>
        <span className="text-xs text-muted-foreground">{unread} unread</span>
      </div>
      <div className="flex-1 overflow-y-auto">
        <NotificationFeed
          EmptyComponent={<EmptyState tab="all" />}
          renderHeader={() => null}
        />
      </div>
    </aside>
  );
}

// ── Slots the layout mounts ───────────────────────────────────────────────

// Sidebar header: the bell (A).
export function NotificationsHeaderSlot() {
  const ready = useContext(ReadyContext);
  const [variant] = useVariant();
  if (!ready || variant !== "A") return null;
  return <BellPopover />;
}

// Top of the sidebar nav: the row that opens the page (B).
export function NotificationsNavSlot() {
  const ready = useContext(ReadyContext);
  const [variant] = useVariant();
  if (!ready || variant !== "B") return null;
  return <NavRow />;
}

// Main area: swaps in the full page (B) while open.
export function NotificationsMainSlot({ children }: { children: ReactNode }) {
  const ready = useContext(ReadyContext);
  const [variant] = useVariant();
  const [open] = useFeedPageOpen();
  if (ready && variant === "B" && open) return <FeedPage />;
  return <>{children}</>;
}

// Right edge of the layout: the rail (C).
export function NotificationsRailSlot() {
  const ready = useContext(ReadyContext);
  const [variant] = useVariant();
  if (!ready || variant !== "C") return null;
  return <Rail />;
}

// ── Floating switcher ─────────────────────────────────────────────────────

export function PrototypeSwitcher() {
  const ready = useContext(ReadyContext);
  const [variant, setVariant] = useVariant();
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      const i = VARIANTS.findIndex((v) => v.key === variant);
      if (e.key === "ArrowLeft") setVariant(VARIANTS[(i + VARIANTS.length - 1) % VARIANTS.length].key);
      if (e.key === "ArrowRight") setVariant(VARIANTS[(i + 1) % VARIANTS.length].key);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (import.meta.env.PROD) return null;
  const i = VARIANTS.findIndex((v) => v.key === variant);
  const current = VARIANTS[i];
  const step = (d: number) =>
    setVariant(VARIANTS[(i + d + VARIANTS.length) % VARIANTS.length].key);

  return (
    <div className="fixed bottom-4 left-1/2 z-[9999] flex -translate-x-1/2 items-center gap-2 rounded-full bg-neutral-900 px-3 py-2 text-sm text-white shadow-2xl ring-1 ring-white/20">
      <button type="button" onClick={() => step(-1)} aria-label="Previous variant" className="rounded-full p-1 hover:bg-white/15">
        <ChevronLeft className="size-4" />
      </button>
      <span className="min-w-44 text-center font-medium">
        {current.key} ({current.name})
      </span>
      <button type="button" onClick={() => step(1)} aria-label="Next variant" className="rounded-full p-1 hover:bg-white/15">
        <ChevronRight className="size-4" />
      </button>
      {ready && <SampleControls setStatus={setStatus} />}
      {status && <span className="max-w-56 truncate text-xs text-white/70">{status}</span>}
    </div>
  );
}

function SampleControls({ setStatus }: { setStatus: (s: string | null) => void }) {
  const { feedClient } = useKnockFeed();
  async function send() {
    setStatus("sending…");
    const res = await fetch("/api/prototype-notify", { method: "POST" });
    const body = await res.json().catch(() => null);
    setStatus(res.ok ? "sent (API trigger)" : `failed: ${body?.error ?? res.status}`);
    // Real-time push should deliver it; fetch as a fallback.
    setTimeout(() => feedClient.fetch(), 1500);
  }
  async function clear() {
    await feedClient.markAllAsArchived();
    setStatus("archived all (empty state)");
  }
  return (
    <>
      <span className="mx-1 h-4 w-px bg-white/25" />
      <button type="button" onClick={send} className="rounded-full px-2 py-1 hover:bg-white/15">
        Send sample
      </button>
      <button type="button" onClick={clear} className="rounded-full px-2 py-1 hover:bg-white/15">
        Clear all
      </button>
    </>
  );
}
