// Oxlint JS plugin: `sql.raw()` only takes a static string. `sql.raw` bypasses
// parameter binding, so any interpolated value is a SQL injection.
import { definePlugin, defineRule } from "@oxlint/plugins";

const isStaticString = (node) =>
  (node.type === "Literal" && typeof node.value === "string") ||
  (node.type === "TemplateLiteral" && node.expressions.length === 0);

const isSqlRaw = (callee) =>
  callee.type === "MemberExpression" &&
  !callee.computed &&
  callee.object.type === "Identifier" &&
  callee.object.name === "sql" &&
  callee.property.type === "Identifier" &&
  callee.property.name === "raw";

const noDynamicSqlRaw = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow dynamic strings in sql.raw (SQL injection).",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isSqlRaw(node.callee)) return;
        const [arg] = node.arguments;
        if (arg && isStaticString(arg)) return;
        context.report({
          node,
          message:
            "sql.raw() only accepts a static string. Bind values with the sql`` tag or drizzle operators (like, eq, ...).",
        });
      },
    };
  },
});

export default definePlugin({
  meta: { name: "local" },
  rules: { "no-dynamic-sql-raw": noDynamicSqlRaw },
});
