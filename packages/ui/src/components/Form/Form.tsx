'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../cx.ts';

export type FormProps = ComponentPropsWithoutRef<'form'>;

// A vertical form: its children are the fields and the submit button, one under another.
export function Form({ className, ...rest }: FormProps) {
  return <form noValidate {...rest} className={cx('flex flex-col gap-4', className)} />;
}
