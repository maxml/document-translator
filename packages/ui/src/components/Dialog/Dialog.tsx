'use client';

import { useEffect, useId, useRef } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cx } from '../cx.ts';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type DialogProps = ComponentPropsWithoutRef<'div'> & {
  open: boolean;
  title: string;
  tone?: 'default' | 'destructive';
  onClose?: () => void;
  actions?: ReactNode;
  children?: ReactNode;
};

export function Dialog({
  open,
  title,
  tone = 'default',
  onClose,
  actions,
  children,
  className,
  onKeyDown,
  ...props
}: DialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      return;
    }

    const panel = panelRef.current;

    if (!panel) {
      return;
    }

    const previouslyFocusedElement = document.activeElement as HTMLElement | null;
    const getFocusableElements = () =>
      Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));

    (getFocusableElements()[0] ?? panel).focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const focusableElements = getFocusableElements();
      const firstFocusableElement = focusableElements[0];
      const lastFocusableElement = focusableElements[focusableElements.length - 1];

      if (!firstFocusableElement || !lastFocusableElement) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const activeElement = document.activeElement;

      if (activeElement === panel || !panel.contains(activeElement)) {
        event.preventDefault();
        (event.shiftKey ? lastFocusableElement : firstFocusableElement).focus();
      } else if (event.shiftKey && activeElement === firstFocusableElement) {
        event.preventDefault();
        lastFocusableElement.focus();
      } else if (!event.shiftKey && activeElement === lastFocusableElement) {
        event.preventDefault();
        firstFocusableElement.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);

      if (previouslyFocusedElement && document.contains(previouslyFocusedElement)) {
        previouslyFocusedElement.focus();
      }
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-header/80 p-4">
      <div
        {...props}
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          'w-full max-w-md bg-surface text-fg rounded-lg border p-6',
          tone === 'destructive' ? 'border-danger' : 'border-border',
          className,
        )}
        onKeyDown={(event) => {
          onKeyDown?.(event);
        }}
      >
        <h2
          id={titleId}
          className={cx(
            'font-display text-body font-semibold',
            tone === 'destructive' ? 'text-danger-fg' : 'text-fg',
          )}
        >
          {title}
        </h2>
        <div className="mt-3 text-body text-fg-muted">{children}</div>
        {actions != null && <div className="mt-6 flex justify-end gap-3">{actions}</div>}
      </div>
    </div>
  );
}
