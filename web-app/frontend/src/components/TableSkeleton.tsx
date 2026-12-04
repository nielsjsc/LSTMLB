import React from 'react';

interface TableSkeletonProps {
  rows?: number;
  cols?: number;
}

const TableSkeleton: React.FC<TableSkeletonProps> = ({ rows = 12, cols = 8 }) => (
  <div className="bg-white rounded-md border border-gray-200 shadow-card overflow-hidden animate-pulse">
    <div className="bg-gray-50 border-b border-gray-200 px-4 py-3 flex items-center gap-4">
      {Array.from({ length: cols }).map((_, i) => (
        <div
          key={i}
          className={`h-2.5 rounded bg-gray-200 ${i === 0 ? 'w-32' : 'w-14 ml-auto'}`}
        />
      ))}
    </div>
    <div className="divide-y divide-gray-100">
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className={`px-4 py-2.5 flex items-center gap-4 ${r % 2 === 1 ? 'bg-[#FAF9F6]' : 'bg-white'}`}
        >
          {Array.from({ length: cols }).map((__, c) => (
            <div
              key={c}
              className={`h-3 rounded bg-gray-200/80 ${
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
