import { parseMarkdown, requiredString, requiredStrings } from '../content/markdown.js';

export interface ProjectEntry {
  title: string;
  description: string;
  author: string;
  technologiesUsed: string[];
  coverPhoto: string;
  startDate: string;
  endDate: string;
  featured: boolean;
  slug: string;
  bodyHtml: string;
}

export function parseProjectEntry(source: string, filename: string): ProjectEntry {
  const { frontmatter, bodyHtml } = parseMarkdown(source);
  const featured = frontmatter.featured;
  if (featured !== undefined && typeof featured !== 'boolean') throw new Error('Invalid boolean frontmatter: featured');
  return {
    title: requiredString(frontmatter, 'title'),
    description: requiredString(frontmatter, 'description'),
    author: requiredString(frontmatter, 'author'),
    technologiesUsed: requiredStrings(frontmatter, 'technologiesUsed'),
    coverPhoto: requiredString(frontmatter, 'coverPhoto'),
    startDate: requiredString(frontmatter, 'startDate'),
    endDate: requiredString(frontmatter, 'endDate'),
    featured: featured ?? false,
    slug: `/projects/entries/${filename.replace(/\.md$/, '')}`,
    bodyHtml
  };
}

export function findProjectEntry(entries: readonly ProjectEntry[], slug: string): ProjectEntry | undefined {
  return entries.find((entry) => entry.slug === `/projects/entries/${slug}`);
}

export function sortProjectEntries(entries: readonly ProjectEntry[]): ProjectEntry[] {
  return [...entries].sort((first, second) => {
    if (first.featured !== second.featured) return first.featured ? -1 : 1;
    return second.startDate.localeCompare(first.startDate);
  });
}
