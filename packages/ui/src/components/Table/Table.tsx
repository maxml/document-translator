'use client';

import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cx } from '../cx.ts';

type TableProps = ComponentPropsWithoutRef<'table'> & {
  caption: string;
  columns: { key: string; header: string }[];
  rows: Record<string, ReactNode>[];
  emptyText: string;
};

export function Table({
  caption,
  columns,
  rows,
  emptyText,
  className,
  ...props
}: TableProps) {
  return (
    <table
      {...props}
      className={cx('w-full text-left text-body font-body', className)}
    >
      <caption className="text-fg-muted text-left pb-2">{caption}</caption>
      <thead>
        <tr>
          {columns.map((column) => (
            <th
              key={column.key}
              scope="col"
              className="px-4 py-2 text-label uppercase tracking-label text-fg-muted border-b border-border font-medium"
            >
              {column.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td
              colSpan={columns.length}
              className="px-4 py-3 text-fg-muted border-b border-border"
            >
              {emptyText}
            </td>
          </tr>
        ) : (
          rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {columns.map((column) => (
                <td
                  key={column.key}
                  className="px-4 py-3 text-fg border-b border-border"
                >
                  {row[column.key]}
                </td>
              ))}
            </tr>
          ))
        )}
      </tbody>
    </table>
  );
}
