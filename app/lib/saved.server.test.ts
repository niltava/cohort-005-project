import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { MAX_NOTE_LENGTH } from "./saved";
import {
  getNote,
  isBookmarked,
  listBookmarks,
  listNotes,
  saveNote,
  toggleBookmark,
} from "./saved.server";

type TestDb = ReturnType<typeof createTestDb>;

const T1 = new Date(2026, 9, 6, 12, 0, 0);
const T2 = new Date(2026, 9, 7, 12, 0, 0);
const T3 = new Date(2026, 9, 8, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let lessonIds: number[];

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();
  lessonIds = [1, 2].map(
    (position) =>
      db
        .insert(schema.lessons)
        .values({ moduleId: module.id, title: `Lesson ${position}`, position })
        .returning()
        .get().id
  );
});

function addStudent(name: string) {
  return db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role: schema.UserRole.Student,
    })
    .returning()
    .get();
}

describe("bookmarks", () => {
  it("toggling creates a Bookmark, toggling again removes it", () => {
    expect(toggleBookmark(db, base.user.id, lessonIds[0])).toBe(true);
    expect(isBookmarked(db, base.user.id, lessonIds[0])).toBe(true);

    expect(toggleBookmark(db, base.user.id, lessonIds[0])).toBe(false);
    expect(isBookmarked(db, base.user.id, lessonIds[0])).toBe(false);
  });

  it("never leaves a Student with two Bookmarks on a Lesson", () => {
    toggleBookmark(db, base.user.id, lessonIds[0]);
    toggleBookmark(db, base.user.id, lessonIds[0]);
    toggleBookmark(db, base.user.id, lessonIds[0]);
    expect(listBookmarks(db, base.user.id)).toHaveLength(1);
  });
});

describe("notes", () => {
  it("creates a Note, then saving again replaces it and moves last-edited on", () => {
    saveNote(db, base.user.id, lessonIds[0], "first", T1);
    saveNote(db, base.user.id, lessonIds[0], "second", T2);

    expect(getNote(db, base.user.id, lessonIds[0])).toEqual({
      body: "second",
      updatedAt: T2.toISOString(),
    });
    expect(listNotes(db, base.user.id)).toHaveLength(1);
  });

  it("trims the body", () => {
    saveNote(db, base.user.id, lessonIds[0], "  hello  ", T1);
    expect(getNote(db, base.user.id, lessonIds[0])?.body).toBe("hello");
  });

  it("refuses a Note over the cap and accepts one at exactly the cap", () => {
    const tooLong = saveNote(
      db,
      base.user.id,
      lessonIds[0],
      "a".repeat(MAX_NOTE_LENGTH + 1),
      T1
    );
    expect(tooLong.ok).toBe(false);
    expect(getNote(db, base.user.id, lessonIds[0])).toBeUndefined();

    const atCap = saveNote(
      db,
      base.user.id,
      lessonIds[0],
      "a".repeat(MAX_NOTE_LENGTH),
      T1
    );
    expect(atCap.ok).toBe(true);
  });
});

describe("the Saved lists", () => {
  it("hold only the Student's own rows, newest first, with Lesson and Course", () => {
    const other = addStudent("Other");
    saveNote(db, base.user.id, lessonIds[0], "older", T1);
    saveNote(db, base.user.id, lessonIds[1], "newer", T3);
    saveNote(db, other.id, lessonIds[0], "not mine", T2);
    toggleBookmark(db, other.id, lessonIds[0]);

    expect(listBookmarks(db, base.user.id)).toEqual([]);
    expect(listNotes(db, base.user.id)).toMatchObject([
      {
        body: "newer",
        lessonId: lessonIds[1],
        lessonTitle: "Lesson 2",
        courseTitle: "Test Course",
        courseSlug: "test-course",
      },
      { body: "older", lessonId: lessonIds[0] },
    ]);
  });
});
