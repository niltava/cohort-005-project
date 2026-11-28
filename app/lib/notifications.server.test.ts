import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Knock from "@knocklabs/node";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import {
  getKnockClientConfig,
  notifyCommentReply,
  notifyNewQuestion,
  notifySeatClaimed,
  notifyCommentPosted,
  notifyRefundRequested,
  notifyRefundDecided,
  notifyRefundIssued,
  notifyRefundFailed,
  notifySeatClaimedByCode,
  knockTransport,
  type Notification,
  type NotificationTransport,
} from "./notifications.server";

vi.mock("@knocklabs/node", () => ({ default: vi.fn() }));

let sent: Notification[];
let transport: NotificationTransport;

beforeEach(() => {
  process.env.APP_URL = "https://cadence.example.com";
  sent = [];
  transport = {
    async send(notification) {
      sent.push(notification);
    },
  };
});

const reply = {
  parentAuthorId: 7,
  replierId: 9,
  replierName: "Sam Instructor",
  lessonTitle: "Generics",
  courseSlug: "typescript",
  lessonId: 42,
};

describe("notifyCommentReply", () => {
  it("notifies the parent comment's author with a link to the lesson", async () => {
    await notifyCommentReply(reply, transport);

    expect(sent).toEqual([
      {
        type: "comment-reply",
        recipientId: "7",
        data: {
          actor_name: "Sam Instructor",
          lesson_title: "Generics",
          url: "https://cadence.example.com/courses/typescript/lessons/42",
        },
      },
    ]);
  });

  it("does not notify someone about their own reply", async () => {
    await notifyCommentReply({ ...reply, replierId: 7 }, transport);
    expect(sent).toEqual([]);
  });

  it("swallows a failing transport", async () => {
    const failing: NotificationTransport = {
      async send() {
        throw new Error("Knock is down");
      },
    };
    await expect(notifyCommentReply(reply, failing)).resolves.toBeUndefined();
  });

  it("swallows a transport that throws synchronously", async () => {
    const failing: NotificationTransport = {
      send() {
        throw new Error("boom");
      },
    };
    await expect(notifyCommentReply(reply, failing)).resolves.toBeUndefined();
  });
});

describe("notifyNewQuestion", () => {
  const question = {
    instructorId: 3,
    askerId: 9,
    askerName: "Sam Student",
    lessonTitle: "Generics",
  };

  it("notifies the course's Instructor with a link to the questions page", async () => {
    await notifyNewQuestion(question, transport);
    expect(sent).toEqual([
      {
        type: "new-question",
        recipientId: "3",
        data: {
          actor_name: "Sam Student",
          lesson_title: "Generics",
          url: "https://cadence.example.com/instructor/questions",
        },
      },
    ]);
  });

  it("does not notify the Instructor about their own comment", async () => {
    await notifyNewQuestion({ ...question, askerId: 3 }, transport);
    expect(sent).toEqual([]);
  });
});

describe("notifySeatClaimed", () => {
  const claim = {
    teamAdminId: 3,
    claimantId: 9,
    claimantName: "Sam Student",
    courseTitle: "TypeScript",
  };

  it("notifies the Team Admin with a link to the team page", async () => {
    await notifySeatClaimed(claim, transport);
    expect(sent).toEqual([
      {
        type: "seat-claimed",
        recipientId: "3",
        data: {
          actor_name: "Sam Student",
          course_title: "TypeScript",
          url: "https://cadence.example.com/team",
        },
      },
    ]);
  });

  it("does not notify the claimant of their own claim", async () => {
    await notifySeatClaimed({ ...claim, claimantId: 3 }, transport);
    expect(sent).toEqual([]);
  });
});

describe("notifyRefundRequested", () => {
  function addAdmin(db: ReturnType<typeof createTestDb>, email: string) {
    return db
      .insert(schema.users)
      .values({ name: email, email, role: schema.UserRole.Admin })
      .returning()
      .get();
  }

  it("notifies every Platform Admin except the requester, linking to the Refund queue", async () => {
    const db = createTestDb();
    const base = seedBaseData(db);
    const adminA = addAdmin(db, "a@example.com");
    const adminB = addAdmin(db, "b@example.com");

    await notifyRefundRequested(
      db,
      { requesterId: base.user.id, courseTitle: "TypeScript" },
      transport
    );

    expect(sent).toEqual(
      [adminA, adminB].map((admin) => ({
        type: "refund-needs-attention",
        recipientId: String(admin.id),
        data: {
          kind: "opened",
          course_title: "TypeScript",
          url: "https://cadence.example.com/admin/refunds",
        },
      }))
    );
  });

  it("does not notify a Platform Admin who raised the request themselves", async () => {
    const db = createTestDb();
    seedBaseData(db);
    const requester = addAdmin(db, "a@example.com");
    const other = addAdmin(db, "b@example.com");

    await notifyRefundRequested(
      db,
      { requesterId: requester.id, courseTitle: "TypeScript" },
      transport
    );

    expect(sent.map((n) => n.recipientId)).toEqual([String(other.id)]);
  });
});

describe("notifyCommentPosted", () => {
  it("tells a Student when the Instructor replies to their Discussion Question", async () => {
    const db = createTestDb();
    const base = seedBaseData(db);
    const module = db
      .insert(schema.modules)
      .values({ courseId: base.course.id, title: "Basics", position: 1 })
      .returning()
      .get();
    const lesson = db
      .insert(schema.lessons)
      .values({ moduleId: module.id, title: "Generics", position: 1 })
      .returning()
      .get();
    const question = db
      .insert(schema.comments)
      .values({ lessonId: lesson.id, userId: base.user.id, body: "Why?" })
      .returning()
      .get();
    const answer = db
      .insert(schema.comments)
      .values({
        lessonId: lesson.id,
        userId: base.instructor.id,
        parentId: question.id,
        body: "Because.",
      })
      .returning()
      .get();

    await notifyCommentPosted(db, answer, transport);

    expect(sent).toEqual([
      {
        type: "comment-reply",
        recipientId: String(base.user.id),
        data: {
          actor_name: "Test Instructor",
          lesson_title: "Generics",
          url: `https://cadence.example.com/courses/test-course/lessons/${lesson.id}`,
        },
      },
    ]);

  });

  function setup() {
    const db = createTestDb();
    const base = seedBaseData(db);
    const module = db
      .insert(schema.modules)
      .values({ courseId: base.course.id, title: "Basics", position: 1 })
      .returning()
      .get();
    const lesson = db
      .insert(schema.lessons)
      .values({ moduleId: module.id, title: "Generics", position: 1 })
      .returning()
      .get();
    const comment = (userId: number) =>
      db
        .insert(schema.comments)
        .values({ lessonId: lesson.id, userId, body: "Why?" })
        .returning()
        .get();
    return { db, base, comment };
  }

  it("tells the course's Instructor about a Student's Discussion Question", async () => {
    const { db, base, comment } = setup();
    await notifyCommentPosted(db, comment(base.user.id), transport);
    expect(sent).toEqual([
      {
        type: "new-question",
        recipientId: String(base.instructor.id),
        data: {
          actor_name: base.user.name,
          lesson_title: "Generics",
          url: "https://cadence.example.com/instructor/questions",
        },
      },
    ]);
  });

  it("does not notify the Instructor of their own top-level comment", async () => {
    const { db, base, comment } = setup();
    await notifyCommentPosted(db, comment(base.instructor.id), transport);
    expect(sent).toEqual([]);
  });
});

describe("getKnockClientConfig", () => {
  it("is null with no user or without Knock keys", async () => {
    delete process.env.KNOCK_PUBLIC_API_KEY;
    delete process.env.KNOCK_FEED_CHANNEL_ID;
    expect(await getKnockClientConfig(1)).toBeNull();
    process.env.KNOCK_PUBLIC_API_KEY = "pk";
    process.env.KNOCK_FEED_CHANNEL_ID = "feed";
    expect(await getKnockClientConfig(null)).toBeNull();
    delete process.env.KNOCK_PUBLIC_API_KEY;
    delete process.env.KNOCK_FEED_CHANNEL_ID;
  });
});

describe("notifyRefundDecided", () => {
  const decision = {
    buyerId: 5,
    outcome: "approved" as const,
    purchaseKind: "team_licence" as const,
    courseTitle: "TypeScript Basics",
    courseSlug: "typescript",
  };

  it("tells the buyer the outcome, linking to the course page", async () => {
    await notifyRefundDecided(decision, transport);

    expect(sent).toEqual([
      {
        type: "refund-update",
        recipientId: "5",
        data: {
          outcome: "approved",
          purchase_kind: "team_licence",
          course_title: "TypeScript Basics",
          url: "https://cadence.example.com/courses/typescript",
        },
      },
    ]);
  });

  it("reports a decline", async () => {
    await notifyRefundDecided(
      { ...decision, outcome: "declined", purchaseKind: "individual_purchase" },
      transport
    );
    expect(sent[0].data).toMatchObject({
      outcome: "declined",
      purchase_kind: "individual_purchase",
    });
  });

  it("swallows a failing transport", async () => {
    const failing: NotificationTransport = {
      async send() {
        throw new Error("Knock is down");
      },
    };
    await expect(notifyRefundDecided(decision, failing)).resolves.toBeUndefined();
  });
});

describe("notifyRefundIssued", () => {
  it("tells the buyer their Refund was issued", async () => {
    await notifyRefundIssued(
      {
        buyerId: 5,
        purchaseKind: "individual_purchase",
        courseTitle: "TypeScript Basics",
        courseSlug: "typescript",
      },
      transport
    );
    expect(sent).toEqual([
      {
        type: "refund-update",
        recipientId: "5",
        data: {
          outcome: "issued",
          purchase_kind: "individual_purchase",
          course_title: "TypeScript Basics",
          url: "https://cadence.example.com/courses/typescript",
        },
      },
    ]);
  });
});

describe("notifyRefundFailed", () => {
  it("tells every Platform Admin, including the requester, and never the buyer", async () => {
    const db = createTestDb();
    const base = seedBaseData(db);
    const admins = ["a", "b"].map((n) =>
      db
        .insert(schema.users)
        .values({ name: n, email: `${n}@example.com`, role: schema.UserRole.Admin })
        .returning()
        .get()
    );

    await notifyRefundFailed(db, { courseTitle: "TypeScript" }, transport);

    expect(sent).toEqual(
      admins.map((admin) => ({
        type: "refund-needs-attention",
        recipientId: String(admin.id),
        data: {
          kind: "failed",
          course_title: "TypeScript",
          url: "https://cadence.example.com/admin/refunds",
        },
      }))
    );
    expect(sent.map((n) => n.recipientId)).not.toContain(String(base.user.id));
  });
});

describe("notifySeatClaimedByCode", () => {
  it("looks up the Team Admin who bought the licence and notifies them", async () => {
    const db = createTestDb();
    const base = seedBaseData(db);
    const purchase = db
      .insert(schema.purchases)
      .values({
        userId: base.instructor.id,
        courseId: base.course.id,
        amountPaid: 100,
        country: "US",
      })
      .returning()
      .get();
    const team = db.insert(schema.teams).values({}).returning().get();
    db.insert(schema.coupons)
      .values({
        teamId: team.id,
        courseId: base.course.id,
        purchaseId: purchase.id,
        code: "CODE1",
      })
      .run();

    await notifySeatClaimedByCode(
      db,
      { code: "CODE1", claimantId: base.user.id, courseTitle: "TypeScript" },
      transport
    );

    expect(sent).toEqual([
      {
        type: "seat-claimed",
        recipientId: String(base.instructor.id),
        data: {
          actor_name: base.user.name,
          course_title: "TypeScript",
          url: "https://cadence.example.com/team",
        },
      },
    ]);
  });

  it("does nothing for an unknown code", async () => {
    const db = createTestDb();
    const base = seedBaseData(db);
    await notifySeatClaimedByCode(
      db,
      { code: "NOPE", claimantId: base.user.id, courseTitle: "TypeScript" },
      transport
    );
    expect(sent).toEqual([]);
  });
});

describe("never throws", () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
    vi.mocked(Knock).mockReset();
    vi.restoreAllMocks();
  });

  it("swallows a Knock constructor that throws while building the default transport", async () => {
    process.env.KNOCK_API_KEY = "sk";
    vi.mocked(Knock).mockImplementation(() => {
      throw new Error("bad key");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(notifyCommentReply(reply)).resolves.toBeUndefined();
    await expect(
      notifyRefundFailed(createTestDb(), { courseTitle: "x" })
    ).resolves.toBeUndefined();
  });

  it("skips the send and logs when the workflow key env var is missing", async () => {
    const trigger = vi.fn();
    vi.mocked(Knock).mockImplementation(function () {
      return { workflows: { trigger } } as unknown as Knock;
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    delete process.env.KNOCK_WORKFLOW_COMMENT_REPLY;

    await knockTransport("sk").send({
      type: "comment-reply",
      recipientId: "1",
      data: {},
    });

    expect(trigger).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
  });

  it("triggers the workflow named by the env var", async () => {
    const trigger = vi.fn();
    vi.mocked(Knock).mockImplementation(function () {
      return { workflows: { trigger } } as unknown as Knock;
    });
    process.env.KNOCK_WORKFLOW_COMMENT_REPLY = "comment-reply";

    await knockTransport("sk").send({
      type: "comment-reply",
      recipientId: "1",
      data: { a: "b" },
    });

    expect(trigger).toHaveBeenCalledWith("comment-reply", {
      recipients: ["1"],
      data: { a: "b" },
    });
  });
});
