export type PdfPageScale = 0.5 | 1;

export function parsePdfPageScale(value: string | null): PdfPageScale | null {
  if (value === null || value === "1") return 1;
  if (value === "0.5") return 0.5;
  return null;
}

export function nextPdfPageToPreload(page: number, endPage: number): number | null {
  const nextPage = page + 1;
  return Number.isSafeInteger(page) && Number.isSafeInteger(endPage) && nextPage < endPage
    ? nextPage
    : null;
}
