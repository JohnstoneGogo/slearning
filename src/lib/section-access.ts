import { canViewPdfSection, isSectionPageAllowed } from "./pdf-outline";
export { isTableOfContentsSection, firstContentSectionIndex, publicPreviewSectionIndices } from "./pdf-outline";

export function canReadSectionPage(
  hasFullAccess: boolean,
  isPublicPreviewSection: boolean,
  page: number,
  startPage: number,
  endPage: number,
) {
  return canViewPdfSection(hasFullAccess, isPublicPreviewSection) &&
    isSectionPageAllowed(page, startPage, endPage);
}
