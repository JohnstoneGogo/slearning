export interface PdfSection {
  id: number;
  title: string;
  level: number;
  start_page?: number;
  end_page?: number;
  words?: number;
  minutes: number;
  category: { key: string; label: string; hint: string };
  excerpt?: string;
}

export interface PdfOutlineData {
  total_pages?: number;
  total_minutes: number;
  outline_source?: string;
  flat: PdfSection[];
}

export function isTableOfContentsSection(title: string) {
  const normalized = title.trim().replace(/\s+/g, " ").toLowerCase();
  return normalized === "contents" ||
    normalized === "table of contents" ||
    normalized === "table of content";
}

export function readPdfOutline(value: unknown): PdfOutlineData | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const outline = value as Record<string, unknown>;
  if (!Number.isSafeInteger(outline.total_minutes) || !Array.isArray(outline.flat)) return null;

  const flat: PdfSection[] = [];
  for (const value of outline.flat) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const section = value as Record<string, unknown>;
    const category = section.category;
    if (
      !Number.isSafeInteger(section.id) ||
      typeof section.title !== 'string' ||
      !Number.isSafeInteger(section.level) ||
      !Number.isSafeInteger(section.minutes) ||
      !category ||
      typeof category !== 'object' ||
      typeof (category as Record<string, unknown>).label !== 'string'
    ) return null;
    flat.push({
      id: section.id as number,
      title: section.title,
      level: section.level as number,
      minutes: section.minutes as number,
      category: category as PdfSection['category'],
      ...(Number.isSafeInteger(section.start_page) ? { start_page: section.start_page as number } : {}),
      ...(Number.isSafeInteger(section.end_page) ? { end_page: section.end_page as number } : {}),
      ...(Number.isSafeInteger(section.words) ? { words: section.words as number } : {}),
      ...(typeof section.excerpt === 'string' ? { excerpt: section.excerpt } : {}),
    });
  }

  if (!flat.length) return null;
  return {
    total_minutes: outline.total_minutes as number,
    flat,
    ...(Number.isSafeInteger(outline.total_pages) ? { total_pages: outline.total_pages as number } : {}),
    ...(typeof outline.outline_source === 'string' ? { outline_source: outline.outline_source } : {}),
  };
}

/**
 * Index of the first non-ToC section that has a valid page range.
 * Returns -1 if none exists.
 */
export function firstContentSectionIndex(flat: PdfSection[]): number {
  return flat.findIndex(
    s => !isTableOfContentsSection(s.title) &&
      Number.isSafeInteger(s.start_page) && (s.start_page ?? 0) >= 1 &&
      Number.isSafeInteger(s.end_page) && (s.end_page ?? 0) >= (s.start_page ?? 0),
  );
}

/**
 * Set of section indices that are publicly readable for a preview lesson:
 * the ToC section (if present) and the first real content section.
 */
export function publicPreviewSectionIndices(flat: PdfSection[]): Set<number> {
  const indices = new Set<number>();
  const tocIndex = flat.findIndex(s => isTableOfContentsSection(s.title));
  if (tocIndex >= 0) indices.add(tocIndex);
  const contentIndex = firstContentSectionIndex(flat);
  if (contentIndex >= 0) indices.add(contentIndex);
  return indices;
}

/** Public outline for a preview lesson: ToC section + first content section. */
export function publicPdfOutline(value: unknown, preview: boolean): PdfOutlineData | null {
  if (!preview) return null;
  const outline = readPdfOutline(value);
  if (!outline) return null;
  const previewIndices = publicPreviewSectionIndices(outline.flat);
  const sections = outline.flat.filter((_, i) => previewIndices.has(i));
  if (!sections.length) return null;
  const total_minutes = sections.reduce((sum, s) => sum + s.minutes, 0);
  return { total_minutes, flat: sections };
}

export function isSectionPageAllowed(page: number, startPage: number, endPage: number) {
  return Number.isSafeInteger(page) &&
    Number.isSafeInteger(startPage) &&
    Number.isSafeInteger(endPage) &&
    startPage >= 1 &&
    endPage >= startPage &&
    page >= startPage &&
    page <= endPage;
}

export function canViewPdfSection(hasFullAccess: boolean, isPublicPreviewSection: boolean) {
  return hasFullAccess || isPublicPreviewSection;
}
