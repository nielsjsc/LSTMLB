import React from 'react';

interface TableSkeletonProps {
  rows?: number;
  cols?: number;
}

const TableSkeleton: React.FC<TableSkeletonProps> = ({ rows = 12, cols = 8 }) => (
  <div className="bg-white border-y sm:border border-slate-200 overflow-hidden animate-pulse">
    <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex items-center gap-4">
      {Array.from({ length: cols }).map((_, i) => (
        <div
          key={i}
          className={`h-2.5 rounded bg-slate-200 ${i === 0 ? 'w-32' : 'w-14 ml-auto'}`}
        />
      ))}
    </div>
    <div className="divide-y divide-slate-100">
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className={`px-4 py-3 flex items-center gap-4 ${r % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}`}
        >
          {Array.from({ length: cols }).map((__, c) => (
            <div
              key={c}
              className={`h-3 rounded bg-slate-200/75 ${
                c === 0 ? 'w-36' : c === 1 ? 'w-10' : 'w-12 ml-auto'
              }`}
            />
          ))}
        </div>
      ))}
    </div>
  </div>
);

export default TableSkeleton;
