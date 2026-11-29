# Coding standards

Mechanical rules (formatting, banned syntax, import shape) belong in
automated checks, not here. This file holds the judgement calls.

## Errors and validation

### Fail with a thrown response, not a return value

A loader or an action that cannot continue throws. It does not return an
error shape for the component to unpack.

```ts
if (!course) throw data("Course not found", { status: 404 });
```

The route then has one success path. A returned error shape gives every
component a second path to forget about.

### Validate at the edge, trust inside

Parse once, at the boundary, with a zod schema. After that the value has a
type and you do not check it again. Do not read `formData.get("x") as string`:
the cast is a lie the type checker believes.

### Catch the narrowest thing you can

A bare `catch` that swallows everything hides the bug you are about to spend
a day on.

### Do not use a default parameter to hide a required one

If the caller must always pass it, make them.

## Data and permissions

### Check permission in the action, not only the loader

A loader guard does not protect an action. They are separate requests. For a
week anybody who was signed in could approve a refund by posting to
`/admin/refunds`.

### Wrap related writes in a transaction

Two writes that must both land, or neither, go in a transaction. If the second
one fails and the first stayed, you have invented a state nothing knows how to
read. (The refund bug: the refund was approved, the enrollment was never
ended, and the learner kept the course.)

### Soft-delete anything a person can point at

If another row references it, or a person has a link to it, do not delete it.
Mark it deleted and filter it out on read. Deleting a lesson used to take the
learners' notes and bookmarks with it.

### Paginate anything that can grow

A query with no limit is fine on a seeded database and fatal on a real one.
If the row count is a function of how long the product has been alive, add a
limit. The instructor's students page timed out on the first big course.

### Avoid the N+1

One query in a loop is N+1 queries. Use a join, or one query with an `IN`.
(The notes loader ran one query per lesson, forty lessons per course.)

## Design

### Derive, do not store

If a value can be worked out from another value you already hold, work it out.
Storing it gives you two things that must agree, and one day they will not.

```ts
// Bad
const [items, setItems] = useState(rows);
const [count, setCount] = useState(rows.length);

// Good
const [items, setItems] = useState(rows);
const count = items.length;
```

### Prefer composition to configuration

A function that takes a `mode` flag and branches on it is two functions that
have not been separated yet. The same goes for a component with a `variant`
prop that changes what it renders rather than how it looks.

### Split a component when it grows a second reason to change

A component that both fetches and lays out is two components. Pull the layout
out and pass it what it needs.

### Do not put a side effect in the render path

Rendering is for working out what the output is, not for doing something.
Anything that touches the outside world belongs in an effect or an action.

### Prefer a pure function

If it can be written without reading the clock, the database or the network,
write it that way. It is the only kind of function that is pleasant to test.

### Never mutate a value you were handed

Take a copy, change the copy, hand the copy back. A caller that passed you
something does not expect to find it different afterwards.

### Return early rather than nesting

A guard clause at the top beats an `else` at the bottom.

## Naming

### Name a boolean so it reads as a question

`isPublished`, `hasSeats`, `canRefund`. Not `published`, `seats`, `refund`.

### Name a function for what it returns, not how it works

`getPendingRefunds`, not `queryRefundsTableFilteredByStatus`.

### Let the code explain itself

Name and extract until a comment is unnecessary. A comment earns its place
only for a _why_ the code cannot express: a constraint, a decision, a link to
the ADR behind it.

## Tests

### Arrange tests through the module under test

Test setup calls the module's own functions. When the function you need does
not exist, add it to the module rather than inserting rows directly, so a
change to how the module stores its data leaves its tests alone.

### Name a test for the behaviour, not the function

`"refuses a refund after the window closes"`, not `"refund test 3"`.
