import { z } from "zod";

export const searchInputSchema = z.object({
  query: z.string().trim().min(1).max(200),
  locale: z.enum(["zh", "en"]).default("zh"),
  limit: z.number().int().min(1).max(20).default(8),
});

export const searchResultSchema = z.object({
  title: z.string(),
  description: z.string(),
  url: z.string().url(),
  snippet: z.string().max(299),
});

export const searchOutputSchema = z.object({
  results: z.array(searchResultSchema),
});

export type SearchInput = z.infer<typeof searchInputSchema>;
export type SearchResult = z.infer<typeof searchResultSchema>;
