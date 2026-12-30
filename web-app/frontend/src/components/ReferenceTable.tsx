import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';

export interface ReferenceColumn<T> {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  sortKey?: string;
  headerTitle?: string;
  minWidth?: string;
  headerClassName?: string;
  cellClassName?: string;
  /** Render only on desktop (`>= md`); automatically hides mobile stacked meta line on desktop */
  desktopOnly?: boolean;
  render: (row: T, index: number) => React.ReactNode;
}

export interface GlossaryItem {
  term: string;
  definition: string;
}

export interface ReferenceTableProps<T> {
  rows: T[];
  rowKey: (row: T, index: number) => string | number;
  /** First frozen column: Rank + Player Name link + compact muted meta line */
  renderFrozenCell: (row: T, index: number) => {
    rank?: string | number | null;
    name: string;
    to: string;
    meta?: string | null;
  };
  frozenHeader?: string;
  frozenSortKey?: string;
  columns: ReferenceColumn<T>[];
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
  onSort?: (key: string) => void;
  /** Optional 1-line summary + collapsible column key footer */
  glossaryLead?: string;
  glossaryItems?: GlossaryItem[];
  emptyMessage?: string;
  loading?: boolean;
  /** Cap frozen column width on mobile (default 148px) */
  frozenMaxWidthClass?: string;
  /** Explicitly hide frozen cell's compact sub-line on desktop (`>= md`) */
  hideMetaOnDesktop?: boolean;
  /** Opt-in tighter desktop (`>= md`) typography and padding for wide stat tables; leaves `< md` mobile untouched */
  compactDesktop?: boolean;
  onRowLinkClick?: (row: T) => void;
}

function ReferenceTable<T>({
  rows,
  rowKey,
  renderFrozenCell,
  frozenHeader = 'Player',
  frozenSortKey,
  columns,
  sortBy,
  sortDirection = 'desc',
  onSort,
  glossaryLead,
  glossaryItems,
  emptyMessage = 'No matching players.',
  loading = false,
  frozenMaxWidthClass = 'max-w-[148px] sm:max-w-[190px] md:max-w-[240px]',
  hideMetaOnDesktop,
  compactDesktop = false,
  onRowLinkClick,
}: ReferenceTableProps<T>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrolledLeft, setScrolledLeft] = useState(false);
  const [hasMoreRight, setHasMoreRight] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const shouldHideMetaDesktop = hideMetaOnDesktop ?? columns.some((c) => c.desktopOnly);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setScrolledLeft(el.scrollLeft > 2);
    setHasMoreRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    window.addEventListener('resize', updateScrollState);
    return () => window.removeEventListener('resize', updateScrollState);
  }, [updateScrollState, rows.length, columns.length]);

  const renderSortArrow = (key?: string) => {
    if (!key || sortBy !== key) return null;
    return (
      <span className="ml-0.5 text-navy-700 font-bold" aria-hidden="true">
        {sortDirection === 'asc' ? '↑' : '↓'}
      </span>
    );
  };

  return (
    <div className="w-full bg-white">
      <div className="relative w-full">
        <div
          ref={scrollRef}
          onScroll={updateScrollState}
          className="overflow-x-auto w-full"
        >
          <table
            className={`w-full border-separate border-spacing-0 text-[12px] ${
              compactDesktop ? 'md:text-[11.5px]' : 'md:text-[12px]'
            } tabular-nums`}
          >
            <thead>
              <tr>
                {/* Frozen Left Header: Rk · Player */}
                <th
                  scope="col"
                  onClick={frozenSortKey && onSort ? () => onSort(frozenSortKey) : undefined}
                  className={`sticky left-0 z-20 bg-slate-100 border-t-2 border-navy-700 border-b border-slate-300 px-1.5 ${
                    compactDesktop
                      ? 'md:px-2 py-1.5 md:py-1.5 text-[10.5px] md:text-[10.5px]'
                      : 'md:px-2 py-1.5 md:py-1.5 text-[10.5px] md:text-[10.5px]'
                  } text-left font-semibold uppercase tracking-wider text-slate-600 whitespace-nowrap select-none ${frozenMaxWidthClass} ${
                    frozenSortKey && onSort ? 'cursor-pointer hover:text-navy-700' : ''
                  } ${
                    scrolledLeft
                      ? 'border-r border-slate-300 shadow-[2px_0_4px_rgba(15,23,42,0.06)]'
                      : 'border-r border-slate-200/80 md:border-r-0 md:shadow-none'
                  }`}
                >
                  {frozenHeader}
                  {renderSortArrow(frozenSortKey)}
                </th>

                {columns.map((col) => {
                  const sortable = Boolean(col.sortKey && onSort);
                  const isActive = Boolean(col.sortKey && sortBy === col.sortKey);
                  const alignCls =
                    col.align === 'left'
                      ? 'text-left'
                      : col.align === 'center'
                      ? 'text-center'
                      : 'text-right';
                  const visCls = col.desktopOnly ? 'hidden md:table-cell' : '';
                  return (
                    <th
                      key={col.key}
                      scope="col"
                      title={col.headerTitle}
                      onClick={sortable ? () => onSort!(col.sortKey!) : undefined}
                      style={col.minWidth ? { minWidth: col.minWidth } : undefined}
                      className={`bg-slate-100 border-t-2 border-navy-700 border-b border-slate-300 px-2 ${
                        compactDesktop
                          ? 'md:px-1.5 py-1.5 md:py-1.5 text-[10.5px] md:text-[10.5px]'
                          : 'md:px-2 py-1.5 md:py-1.5 text-[10.5px] md:text-[10.5px]'
                      } font-semibold uppercase tracking-wider whitespace-nowrap select-none ${alignCls} ${visCls} ${
                        isActive ? 'text-navy-700' : 'text-slate-600'
                      } ${sortable ? 'cursor-pointer hover:text-navy-700' : ''} ${
                        col.headerClassName || ''
                      }`}
                    >
                      {col.label}
                      {renderSortArrow(col.sortKey)}
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length + 1}
                    className="px-3 py-8 text-center text-xs text-slate-500 border-b border-slate-200"
                  >
                    {loading ? 'Loading…' : emptyMessage}
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => {
                  const isOdd = idx % 2 === 1;
                  const rowBg = isOdd ? 'bg-[#f8fafc]' : 'bg-white';
                  const frozen = renderFrozenCell(row, idx);

                  return (
                    <tr
                      key={rowKey(row, idx)}
                      className={`${rowBg} hover:bg-slate-100/70 transition-colors`}
                    >
                      {/* Frozen Left Data Cell */}
                      <td
                        className={`sticky left-0 z-10 ${rowBg} border-b border-slate-200/90 px-1.5 ${
                          compactDesktop ? 'md:px-2 py-1 md:py-1' : 'md:px-2 py-1 md:py-1'
                        } align-middle ${frozenMaxWidthClass} ${
                          scrolledLeft
                            ? 'border-r border-slate-300 shadow-[2px_0_4px_rgba(15,23,42,0.06)]'
                            : 'border-r border-slate-200/80 md:border-r-0 md:shadow-none'
                        }`}
                      >
                        <div className="flex items-baseline gap-0.5 md:gap-1.5 min-w-0 leading-tight">
                          {frozen.rank !== undefined && frozen.rank !== null && frozen.rank !== '' && (
                            <span className="text-[10px] md:text-[10.5px] font-mono text-slate-400 shrink-0 min-w-[12px] md:min-w-[18px]">
                              {frozen.rank}
                            </span>
                          )}
                          <Link
                            to={frozen.to}
                            onClick={onRowLinkClick ? () => onRowLinkClick(row) : undefined}
                            className={`text-[13px] ${
                              compactDesktop ? 'md:text-[11.5px]' : 'md:text-[12px]'
                            } font-semibold text-navy-700 hover:underline truncate`}
                          >
                            {frozen.name}
                          </Link>
                        </div>
                        {frozen.meta && (
                          <div
                            className={`text-[10.5px] text-slate-500 leading-tight truncate mt-0.5 pl-[14px] ${
                              shouldHideMetaDesktop ? 'md:hidden' : ''
                            }`}
                          >
                            {frozen.meta}
                          </div>
                        )}
                      </td>

                      {columns.map((col) => {
                        const alignCls =
                          col.align === 'left'
                            ? 'text-left'
                            : col.align === 'center'
                            ? 'text-center'
                            : 'text-right';
                        const visCls = col.desktopOnly ? 'hidden md:table-cell' : '';
                        return (
                          <td
                            key={col.key}
                            className={`border-b border-slate-200/90 px-2 ${
                              compactDesktop ? 'md:px-1.5 py-1 md:py-1' : 'md:px-2 py-1 md:py-1'
                            } align-middle whitespace-nowrap ${alignCls} ${visCls} ${
                              col.cellClassName || ''
                            }`}
                          >
                            {col.render(row, idx)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Subtle right-edge horizontal scroll fade gradient on mobile */}
        {hasMoreRight && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 right-0 bottom-0 w-5 bg-gradient-to-l from-white/90 to-transparent"
          />
        )}
      </div>

      {/* Self-Explaining Collapsible Glossary Footer */}
      {(glossaryLead || (glossaryItems && glossaryItems.length > 0)) && (
        <div className="border-b border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-[11px] text-slate-600">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            {glossaryLead && <span>{glossaryLead}</span>}
            {glossaryItems && glossaryItems.length > 0 && (
              <button
                type="button"
                onClick={() => setGlossaryOpen((o) => !o)}
                className="font-semibold text-navy-700 hover:underline whitespace-nowrap ml-auto"
              >
                Column key {glossaryOpen ? '▴' : '▾'}
              </button>
            )}
          </div>
          {glossaryOpen && glossaryItems && glossaryItems.length > 0 && (
            <dl className="mt-2 pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 text-[11px]">
              {glossaryItems.map((item) => (
                <div key={item.term} className="flex items-baseline gap-1.5">
                  <dt className="font-mono font-semibold text-slate-800 shrink-0">{item.term}:</dt>
                  <dd className="text-slate-600">{item.definition}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}

export default ReferenceTable;
