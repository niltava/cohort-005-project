import Knock from "@knocklabs/node";
import { signUserToken } from "@knocklabs/node/lib/tokenSigner";
import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { absoluteUrl } from "~/lib/app-url.server";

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
      const workflowKey =
        process.env[WORKFLOW_ENV_VARS[notification.type]] || notification.type;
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

async function deliver(
  notification: Notification,
  transport: NotificationTransport
): Promise<void> {
  try {
    await transport.send(notification);
  } catch (error) {
    console.error(
      `Failed to send ${notification.type} Notification to ${notification.recipientId}:`,
      error
    );
  }
}

// ─── Catalogue events ───
// One function per event shape. Later events are added here.

export async function notifyCommentReply(
  reply: {
    parentAuthorId: number;
    replierId: number;
    replierName: string;
    lessonTitle: string;
    courseSlug: string;
    lessonId: number;
  },
  transport: NotificationTransport = defaultTransport()
): Promise<void> {
  if (reply.parentAuthorId === reply.replierId) return;
  await deliver(
    {
      type: "comment-reply",
      recipientId: String(reply.parentAuthorId),
      data: {
        actor_name: reply.replierName,
        lesson_title: reply.lessonTitle,
        url: absoluteUrl(
          `/courses/${reply.courseSlug}/lessons/${reply.lessonId}`
        ),
      },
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
  transport: NotificationTransport = defaultTransport()
): Promise<void> {
  if (question.instructorId === question.askerId) return;
  await deliver(
    {
      type: "new-question",
      recipientId: String(question.instructorId),
      data: {
        actor_name: question.askerName,
        lesson_title: question.lessonTitle,
        url: absoluteUrl("/instructor/questions"),
      },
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
  transport: NotificationTransport = defaultTransport()
): Promise<void> {
  if (claim.teamAdminId === claim.claimantId) return;
  await deliver(
    {
      type: "seat-claimed",
      recipientId: String(claim.teamAdminId),
      data: {
        actor_name: claim.claimantName,
        course_title: claim.courseTitle,
        url: absoluteUrl("/team"),
      },
    },
    transport
  );
}

// Call after a Platform Admin approves or declines a Refund Request. Tells the
// buyer the outcome. Always sent: the buyer is never the deciding admin.
export async function notifyRefundDecided(
  decision: {
    buyerId: number;
    outcome: "approved" | "declined";
    purchaseKind: "individual_purchase" | "team_licence";
    courseTitle: string;
    courseSlug: string;
  },
  transport: NotificationTransport = defaultTransport()
): Promise<void> {
  await deliver(
    {
      type: "refund-update",
      recipientId: String(decision.buyerId),
      data: {
        outcome: decision.outcome,
        purchase_kind: decision.purchaseKind,
        course_title: decision.courseTitle,
        url: absoluteUrl(`/courses/${decision.courseSlug}`),
      },
    },
    transport
  );
}

type Db = BetterSQLite3Database<typeof schema>;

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

// Call after a Refund Request is raised. Tells every Platform Admin except the
// requester that a Refund Request needs attention.
export async function notifyRefundRequested(
  db: Db,
  refund: { requesterId: number; courseTitle: string },
  transport: NotificationTransport = defaultTransport()
): Promise<void> {
  try {
    const admins = db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.role, schema.UserRole.Admin))
      .all();
    for (const admin of admins) {
      if (admin.id === refund.requesterId) continue;
      await deliver(
        {
          type: "refund-needs-attention",
          recipientId: String(admin.id),
          data: {
            kind: "opened",
            course_title: refund.courseTitle,
            url: absoluteUrl("/admin/refunds"),
          },
        },
        transport
      );
    }
  } catch (error) {
    console.error("Failed to build Refund Request Notification:", error);
  }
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
