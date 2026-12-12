import { z } from "zod";
import { WORK_STAGES, WORK_TOPICS } from "./works";

export const workFrontmatterFields = {
  description: z.string().min(1),
  author: z.string().min(1),
  authorGithub: z
    .string()
    .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/)
    .optional(),
  date: z.coerce.date(),
  topics: z.array(z.enum(WORK_TOPICS)).min(1),
  stage: z.enum(WORK_STAGES),
  tools: z.array(z.string().min(1)).min(1),
  stack: z.array(z.string().min(1)).default([]),
  demo: z.string().url().optional(),
  repo: z.string().url().optional(),
  cover: z.string().optional(),
  featured: z.boolean().default(false),
  sample: z.boolean().default(false),
};

export const TRY_LINK_RULE = {
  check: (fm: { demo?: string; repo?: string }) => Boolean(fm.demo || fm.repo),
  message: "作品至少要有 demo 或 repo 其中一个试用链接",
  path: ["demo"],
};

export const workFrontmatterSchema = z
  .object({ title: z.string().min(1), ...workFrontmatterFields })
  .refine(TRY_LINK_RULE.check, {
    message: TRY_LINK_RULE.message,
    path: TRY_LINK_RULE.path,
  });
