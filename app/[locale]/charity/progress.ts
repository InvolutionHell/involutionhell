import { z } from "zod";
export const contactGroups = [
  "expert",
  "university",
  "institution",
  "school",
] as const;
export const contactStatuses = [
  "planned",
  "sent",
  "replied",
  "testing",
] as const;
export const contactSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  organization: z.string().trim().min(1).max(120),
  group: z.enum(contactGroups),
  status: z.enum(contactStatuses),
  updatedAt: z.string().datetime(),
  note: z.string().max(500),
});
export type Contact = z.infer<typeof contactSchema>;
export const milestoneSchema = z.object({
  id: z.enum(["research", "software", "prototype", "testing", "delivery"]),
  status: z.enum(["planned", "active", "done"]),
  updatedAt: z.string().datetime(),
});
export type Milestone = z.infer<typeof milestoneSchema>;
export const snapshotSchema = z.object({
  asOf: z.string().datetime(),
  contacts: z.array(contactSchema).max(300),
  milestones: z.array(milestoneSchema).length(5),
});
export type Snapshot = z.infer<typeof snapshotSchema>;
