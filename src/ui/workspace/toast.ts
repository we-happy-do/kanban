'use client';

import Link from 'next/link';
import { createElement, type CSSProperties } from 'react';
import { toast } from 'sonner';

export type NotifySuccessOptions = {
  actionLabel?: string;
  href?: string;
  onAction?: () => void;
};

let toastSeq = 0;

const containerStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: '6px 10px',
  minWidth: 0,
};

const messageStyle: CSSProperties = {
  overflowWrap: 'anywhere',
};

const actionStyle: CSSProperties = {
  color: 'var(--ws-primary)',
  fontWeight: 600,
  textDecoration: 'none',
  whiteSpace: 'nowrap',
  background: 'transparent',
  border: 'none',
  padding: 0,
  cursor: 'pointer',
  fontSize: 'inherit',
};

export function notifySuccess(message: string, options?: NotifySuccessOptions): void {
  const toastId = `workspace-status-${++toastSeq}`;
  const actionLabel = options?.actionLabel;
  const href = options?.href;
  const onAction = options?.onAction;

  const actionNode =
    actionLabel && href
      ? createElement(
          Link,
          {
            href,
            scroll: false,
            style: actionStyle,
            onClick: () => {
              onAction?.();
              toast.dismiss(toastId);
            },
          },
          actionLabel,
        )
      : actionLabel && onAction
        ? createElement(
            'button',
            {
              type: 'button',
              style: actionStyle,
              onClick: () => {
                onAction();
                toast.dismiss(toastId);
              },
            },
            actionLabel,
          )
        : null;

  const content = createElement(
    'div',
    { role: 'status', style: containerStyle },
    createElement('span', { style: messageStyle }, message),
    actionNode,
  );

  toast.success(content, {
    id: toastId,
    duration: 4500,
  });
}

export function notifyWarning(message: string): void {
  const toastId = `workspace-warning-${++toastSeq}`;
  const content = createElement(
    'div',
    { role: 'status', style: containerStyle },
    createElement('span', { style: messageStyle }, message),
  );

  toast.warning(content, {
    id: toastId,
    duration: 5500,
  });
}
