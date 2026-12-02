import { z } from "zod";
import { catalogFields, findCatalogField } from "@/server/catalog";

const text = (max: number) => z.string().trim().min(1).max(max);
const fieldId = z
  .string()
  .refine(
    (id) => !!findCatalogField(id),
    "Use a published field placement ID.",
  );
const references = z.array(fieldId).max(24);
export const demoId = z.string().regex(/^[a-z][a-z0-9-]{0,49}$/);
const section = z.strictObject({
  title: text(96),
  text: text(1200),
  fields: references,
});
export const demoSchema = z
  .strictObject({
    version: z.literal(1),
    id: demoId,
    name: text(75),
    website: z
      .string()
      .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,62})\.)+example$/)
      .max(100),
    category: text(110),
    sources: z
      .array(
        z.strictObject({
          title: text(96),
          path: z
            .string()
            .regex(/^\/(?!\/)[a-z0-9/_-]*$/)
            .max(120)
            .nullable(),
          url: z
            .url({ protocol: /^https$/ })
            .max(1200)
            .optional(),
          excerpt: text(1600).optional(),
        }),
      )
      .min(1)
      .max(20),
    fields: z
      .array(
        z.strictObject({
          id: fieldId,
          value: text(1600),
          source: z.number().int().nonnegative(),
        }),
      )
      .min(1)
      .max(401),
    relationships: z
      .array(
        z.strictObject({
          from: fieldId,
          to: fieldId,
          label: text(100),
        }),
      )
      .max(30)
      .optional(),
    scenario: z.strictObject({
      title: text(96),
      prompt: text(600),
      action: text(45),
      grants: z
        .array(z.strictObject({ title: text(96), fields: references.min(1) }))
        .min(1)
        .max(8),
      results: z.array(section).max(12),
      skill: z
        .strictObject({
          title: text(96),
          field: fieldId,
          steps: z.array(text(320)).min(1).max(10),
          question: text(320),
          answerLabel: text(65),
          draft: text(900),
        })
        .optional(),
    }),
  })
  .superRefine((demo, ctx) => {
    const known = new Set(demo.fields.map((f) => f.id));
    if (
      demo.relationships?.some(
        ({ from, to }) => from === to || !known.has(from) || !known.has(to),
      )
    )
      ctx.addIssue({
        code: "custom",
        path: ["relationships"],
        message: "Link two different populated fields.",
      });
    if (
      known.size !== demo.fields.length ||
      demo.fields.some((f) => f.source >= demo.sources.length)
    )
      ctx.addIssue({
        code: "custom",
        path: ["fields"],
        message:
          "Each field must be unique and linked to an existing source index.",
      });
    const grants = demo.scenario.grants;
    if (
      new Set(demo.scenario.results.map((r) => r.title)).size !==
        demo.scenario.results.length ||
      demo.scenario.results.some((result) =>
        [...result.text.matchAll(/\{\{(fld_\d{4})\}\}/g)].some(
          (match) => !result.fields.includes(match[1]),
        ),
      )
    )
      ctx.addIssue({
        code: "custom",
        path: ["scenario", "results"],
        message:
          "Result titles must be unique. List each field placeholder in that result’s citations.",
      });
    const allowed = new Set(grants.flatMap((g) => g.fields));
    const required = demo.scenario.results
      .flatMap((row) => row.fields)
      .concat(demo.scenario.skill ? [demo.scenario.skill.field] : []);
    if (
      new Set(grants.map((g) => g.title)).size !== grants.length ||
      [...allowed].some((id) => !known.has(id)) ||
      required.some((id) => !allowed.has(id))
    )
      ctx.addIssue({
        code: "custom",
        path: ["scenario"],
        message:
          "Grant names must be unique, and every cited field or Skill must exist in a grant.",
      });
  });
export type DemoDefinition = z.infer<typeof demoSchema>;

export function inspectedFields(demo: DemoDefinition) {
  const values = new Map(demo.fields.map((field) => [field.id, field]));
  return catalogFields.flatMap((field) => {
    const entry = values.get(field.id);
    return entry
      ? [{ ...field, value: entry.value, source: entry.source }]
      : [];
  });
}
export type DemoField = ReturnType<typeof inspectedFields>[number];
