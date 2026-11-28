import Knock from "@knocklabs/node";
import { signUserToken } from "@knocklabs/node/lib/tokenSigner";
import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { absoluteUrl } from "~/lib/app-url.server";
import type { PurchaseKind, RefundOutcome } from "~/lib/refunds.server";

// ─── In-app Notifications ───
// A Notification is in-app only (see GLOSSARY.md). Knock delivers them: each
// catalogue event triggers one Knock workflow, whose key comes from an env var.
// Without Knock keys (local dev, tests) nothing is sent. A failed send is
// logged and swallowed, never retried, and never fails the action behind it.

export type NotificationType =
  | "comment-reply"
  | "new-question"
  | "seat-claimed"
  | "refund-needs-attention"
  | "refund-update";

export type Notification = {
  type: NotificationType;
  // Knock user ID: String(user.id).
  recipientId: string;
  // Variables the workflow template reads. `url` is always absolute.
  data: Record<string, string>;
};

export interface NotificationTransport {
  send(notification: Notification): Promise<void>;
}

const WORKFLOW_ENV_VARS: Record<NotificationType, string> = {
  "comment-reply": "KNOCK_WORKFLOW_COMMENT_REPLY",
  "new-question": "KNOCK_WORKFLOW_NEW_QUESTION",
  "seat-claimed": "KNOCK_WORKFLOW_SEAT_CLAIMED",
  "refund-needs-attention": "KNOCK_WORKFLOW_REFUND_NEEDS_ATTENTION",
  "refund-update": "KNOCK_WORKFLOW_REFUND_UPDATE",
};

export function knockTransport(apiKey: string): NotificationTransport {
  const knock = new Knock({ apiKey });
  return {
    async send(notification) {
      const envVar = WORKFLOW_ENV_VARS[notification.type];
      const workflowKey = process.env[envVar];
      if (!workflowKey) {
        console.error(
          `Skipping ${notification.type} Notification: ${envVar} is not set.`
        );
        return;
      }
      await knock.workflows.trigger(workflowKey, {
        recipients: [notification.recipientId],
        data: notification.data,
      });
    },
  };
}

export const noopTransport: NotificationTransport = {
  async send() {},
};

function defaultTransport(): NotificationTransport {
  const apiKey = process.env.KNOCK_API_KEY;
  return apiKey ? knockTransport(apiKey) : noopTransport;
}

type Db = BetterSQLite3Database<typeof schema>;

// The one place a Notification is built and delivered. Skips when the actor is
// the recipient (nobody is told about their own action), makes `url` absolute,
// and logs and swallows every failure, including building the transport.
async function dispatch(
  event: {
    type: NotificationType;
    recipientId: number;
    actorId?: number;
    path: string;
    data: Record<string, string>;
  },
  transport?: NotificationTransport
): Promise<void> {
  if (event.actorId === event.recipientId) return;
  try {
    await (transport ?? defaultTransport()).send({
      type: event.type,
      recipientId: String(event.recipientId),
      data: { ...event.data, url: absoluteUrl(event.path) },
    });
  } catch (error) {
    console.error(
      `Failed to send ${event.type} Notification to ${event.recipientId}:`,
      error
    );
  }
}

// ─── Catalogue events ───
// One function per event shape. None of them ever throws.

export async function notifyCommentReply(
  reply: {
    parentAuthorId: number;
    replierId: number;
    replierName: string;
    lessonTitle: string;
    courseSlug: string;
    lessonId: number;
  },
  transport?: NotificationTransport
): Promise<void> {
  await dispatch(
    {
      type: "comment-reply",
      recipientId: reply.parentAuthorId,
      actorId: reply.replierId,
      path: `/courses/${reply.courseSlug}/lessons/${reply.lessonId}`,
      data: { actor_name: reply.replierName, lesson_title: reply.lessonTitle },
    },
    transport
  );
}

export async function notifyNewQuestion(
  question: {
    instructorId: number;
    askerId: number;
    askerName: string;
    lessonTitle: string;
  },
  transport?: NotificationTransport
): Promise<void> {
  await dispatch(
    {
      type: "new-question",
      recipientId: question.instructorId,
      actorId: question.askerId,
      path: "/instructor/questions",
      data: { actor_name: question.askerName, lesson_title: question.lessonTitle },
    },
    transport
  );
}

export async function notifySeatClaimed(
  claim: {
    teamAdminId: number;
    claimantId: number;
    claimantName: string;
    courseTitle: string;
  },
  transport?: NotificationTransport
): Promise<void> {
  await dispatch(
    {
      type: "seat-claimed",
      recipientId: claim.teamAdminId,
      actorId: claim.claimantId,
      path: "/team",
      data: { actor_name: claim.claimantName, course_title: claim.courseTitle },
    },
    transport
  );
}

// Call after a Seat is claimed with a coupon code. Finds the Team Admin who
// bought the Team Licence and tells them.
export async function notifySeatClaimedByCode(
  db: Db,
  claim: { code: string; claimantId: number; courseTitle: string },
  transport?: NotificationTransport
): Promise<void> {
  try {
    const purchase = db
      .select({ userId: schema.purchases.userId })
      .from(schema.coupons)
      .innerJoin(
        schema.purchases,
        eq(schema.coupons.purchaseId, schema.purchases.id)
      )
      .where(eq(schema.coupons.code, claim.code))
      .get();
    const claimant = db
      .select({ name: schema.users.name })
      .from(schema.users)
      .where(eq(schema.users.id, claim.claimantId))
      .get();
    if (!purchase || !claimant) return;
    await notifySeatClaimed(
      {
        teamAdminId: purchase.userId,
        claimantId: claim.claimantId,
        claimantName: claimant.name,
        courseTitle: claim.courseTitle,
      },
      transport
    );
  } catch (error) {
    console.error("Failed to build Seat claimed Notification:", error);
  }
}

type RefundUpdate = {
  buyerId: number;
  purchaseKind: PurchaseKind;
  courseTitle: string;
  courseSlug: string;
};

// Call after a Platform Admin approves or declines a Refund Request. Tells the
// buyer the outcome. Always sent: the buyer is never the deciding admin.
export async function notifyRefundDecided(
  decision: RefundUpdate & { outcome: RefundOutcome },
  transport?: NotificationTransport
): Promise<void> {
  await dispatch(
    {
      type: "refund-update",
      recipientId: decision.buyerId,
      path: `/courses/${decision.courseSlug}`,
      data: {
        outcome: decision.outcome,
        purchase_kind: decision.purchaseKind,
        course_title: decision.courseTitle,
      },
    },
    transport
  );
}

// Call when a Refund has been issued. Tells the buyer.
export async function notifyRefundIssued(
  refund: RefundUpdate,
  transport?: NotificationTransport
): Promise<void> {
  await notifyRefundDecided({ ...refund, outcome: "issued" }, transport);
}


// Call after any comment is saved. A top-level comment (a Discussion Question)
// notifies the course's Instructor; a reply notifies the parent's author (an
// Instructor's answer to a Discussion Question reaches the Student this way).
export async function notifyCommentPosted(
  db: Db,
  comment: typeof schema.comments.$inferSelect,
  transport?: NotificationTransport
): Promise<void> {
  try {
    const replier = db
      .select({ name: schema.users.name })
      .from(schema.users)
      .where(eq(schema.users.id, comment.userId))
      .get();
    const lesson = db
      .select({
        title: schema.lessons.title,
        courseSlug: schema.courses.slug,
        instructorId: schema.courses.instructorId,
      })
      .from(schema.lessons)
      .innerJoin(schema.modules, eq(schema.lessons.moduleId, schema.modules.id))
      .innerJoin(schema.courses, eq(schema.modules.courseId, schema.courses.id))
      .where(eq(schema.lessons.id, comment.lessonId))
      .get();
    if (!replier || !lesson) return;
    if (comment.parentId === null) {
      await notifyNewQuestion(
        {
          instructorId: lesson.instructorId,
          askerId: comment.userId,
          askerName: replier.name,
          lessonTitle: lesson.title,
        },
        transport
      );
      return;
    }
    const parent = db
      .select({ userId: schema.comments.userId })
      .from(schema.comments)
      .where(eq(schema.comments.id, comment.parentId))
      .get();
    if (!parent) return;
    await notifyCommentReply(
      {
        parentAuthorId: parent.userId,
        replierId: comment.userId,
        replierName: replier.name,
        lessonTitle: lesson.title,
        courseSlug: lesson.courseSlug,
        lessonId: comment.lessonId,
      },
      transport
    );
  } catch (error) {
    console.error("Failed to build comment Notification:", error);
  }
}

// Tells every Platform Admin that a Refund needs attention. Never the buyer.
async function notifyPlatformAdmins(
  db: Db,
  event: { kind: "opened" | "failed"; courseTitle: string; actorId?: number },
  transport?: NotificationTransport
): Promise<void> {
  try {
    const admins = db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.role, schema.UserRole.Admin))
      .all();
    for (const admin of admins) {
      await dispatch(
        {
          type: "refund-needs-attention",
          recipientId: admin.id,
          actorId: event.actorId,
          path: "/admin/refunds",
          data: { kind: event.kind, course_title: event.courseTitle },
        },
        transport
      );
    }
  } catch (error) {
    console.error("Failed to build Refund Notification:", error);
  }
}

// Call after a Refund Request is raised. Tells every Platform Admin except the
// requester that a Refund Request needs attention.
export async function notifyRefundRequested(
  db: Db,
  refund: { requesterId: number; courseTitle: string },
  transport?: NotificationTransport
): Promise<void> {
  await notifyPlatformAdmins(
    db,
    {
      kind: "opened",
      courseTitle: refund.courseTitle,
      actorId: refund.requesterId,
    },
    transport
  );
}

// Call when a Refund fails. Tells every Platform Admin; the buyer is not told.
export async function notifyRefundFailed(
  db: Db,
  refund: { courseTitle: string },
  transport?: NotificationTransport
): Promise<void> {
  await notifyPlatformAdmins(
    db,
    { kind: "failed", courseTitle: refund.courseTitle },
    transport
  );
}

// ─── Browser feed config ───

export type KnockClientConfig = {
  publicKey: string;
  feedChannelId: string;
  userToken: string;
};

// Everything the browser needs to load one user's feed. Null when the Knock
// env vars aren't set or nobody is logged in, so the app still renders.
export async function getKnockClientConfig(
  userId: number | null
): Promise<KnockClientConfig | null> {
  const publicKey = process.env.KNOCK_PUBLIC_API_KEY;
  const feedChannelId = process.env.KNOCK_FEED_CHANNEL_ID;
  if (!userId || !publicKey || !feedChannelId || !process.env.KNOCK_SIGNING_KEY) {
    return null;
  }
  // Enhanced security: a one-hour RS256 token signed here, no network call.
  const userToken = await signUserToken(String(userId), {
    expiresInSeconds: 3600,
  });
  return { publicKey, feedChannelId, userToken };
}
