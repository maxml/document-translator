'use client';

import { useId } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cx } from '../cx.ts';

export interface FileDropAreaProps extends Omit<
  ComponentPropsWithoutRef<'label'>,
  'children' | 'onChange' | 'onDragOver' | 'onDrop'
> {
  label: ReactNode;
  hint?: ReactNode;
  file?: { name: string; size: number };
  dragOver?: boolean;
  disabled?: boolean;
  accept?: string;
  onFiles?: (files: File[]) => void;
}

function formatFileSize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
  const unitIndex = Math.min(Math.floor(Math.log(size) / Math.log(1024)), units.length - 1);
  const value = size / 1024 ** unitIndex;

  return `${value.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

export function FileDropArea({
  label,
  hint,
  file,
  dragOver = false,
  disabled = false,
  accept,
  onFiles,
  className,
  ...labelProps
}: FileDropAreaProps) {
  const inputId = useId();
  const hintId = useId();
  const labelId = useId();

  return (
    <label
      {...labelProps}
      htmlFor={inputId}
      className={cx(
        'block rounded-lg border-2 border-dashed p-8 text-center',
        dragOver ? 'border-focus bg-overlay' : 'border-border bg-surface',
        'focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus',
        disabled && 'cursor-not-allowed opacity-50',
        className,
      )}
      onDragOver={(event) => {
        event.preventDefault();
      }}
      onDrop={(event) => {
        event.preventDefault();
        if (!disabled) {
          onFiles?.(Array.from(event.dataTransfer.files));
        }
      }}
    >
      <input
        id={inputId}
        type="file"
        className="sr-only"
        accept={accept}
        disabled={disabled}
        // The name is the label's own words. Left to the wrapping <label>, the name would also take in the hint and the
        // chosen file, and a screen reader would read them as one long name.
        aria-labelledby={labelId}
        aria-describedby={hint ? hintId : undefined}
        onChange={(event) => {
          onFiles?.(Array.from(event.target.files ?? []));
        }}
      />
      <span id={labelId} className="block text-body font-medium text-fg">
        {label}
      </span>
      {hint ? (
        <span
          id={hintId}
          className={cx('mt-2 block text-label', dragOver ? 'text-fg' : 'text-fg-muted')}
        >
          {hint}
        </span>
      ) : null}
      {file ? (
        <span className="mt-4 block">
          <span className="block font-medium text-fg">{file.name}</span>
          <span className={cx('mt-1 block text-label', dragOver ? 'text-fg' : 'text-fg-muted')}>
            {formatFileSize(file.size)}
          </span>
        </span>
      ) : null}
    </label>
  );
}
