import { useEffect, useMemo, useState } from 'react';

export const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 10;

export function useTablePagination<T>(rows: T[], resetKey: string) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState<number>(DEFAULT_PAGE_SIZE);

  useEffect(() => { setPage(1); }, [resetKey]);

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);

  useEffect(() => { if (page !== safePage) setPage(safePage); }, [page, safePage]);

  const pageRows = useMemo(
    () => rows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [rows, safePage, pageSize],
  );

  const setPageSize = (size: number) => {
    setPageSizeState(size);
    setPage(1);
  };

  return {
    pageRows,
    page: safePage,
    pageSize,
    total,
    totalPages,
    rangeStart: total === 0 ? 0 : (safePage - 1) * pageSize + 1,
    rangeEnd: Math.min(safePage * pageSize, total),
    canPrevious: safePage > 1,
    canNext: safePage < totalPages,
    setPage,
    setPageSize,
  };
}

export function TablePagination({
  page, pageSize, total, totalPages, rangeStart, rangeEnd, canPrevious, canNext, onPageChange, onPageSizeChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  rangeStart: number;
  rangeEnd: number;
  canPrevious: boolean;
  canNext: boolean;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  const navClass = 'rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 transition hover:bg-emerald-50 hover:text-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white disabled:hover:text-slate-700';

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-live="polite">Showing {rangeStart}–{rangeEnd} of {total} records</span>
        <label className="flex items-center gap-1.5">
          <span className="text-slate-500">Rows per page</span>
          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {PAGE_SIZE_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      <div className="flex items-center gap-2.5">
        <button type="button" disabled={!canPrevious} onClick={() => onPageChange(page - 1)} aria-label="Previous page" className={navClass}>← Previous</button>
        <span className="font-medium text-slate-700">Page {page} of {totalPages}</span>
        <button type="button" disabled={!canNext} onClick={() => onPageChange(page + 1)} aria-label="Next page" className={navClass}>Next →</button>
      </div>
    </div>
  );
}
