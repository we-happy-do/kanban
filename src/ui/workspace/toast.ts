'use client';

import Link from 'next/link';
import { createElement, type CSSProperties } from 'react';
import { toast } from 'sonner';

export type NotifySuccessOptions = {
  actionLabel?: string;
  href?: string;
  onAction?: () => void;
};

const WORKSPACE_STATUS_TOAST_ID = 'workspace-status-toast';
let toastTick = 0;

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
              toast.dismiss(WORKSPACE_STATUS_TOAST_ID);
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
                toast.dismiss(WORKSPACE_STATUS_TOAST_ID);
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

  toastTick = (toastTick + 1) % 2;
  toast.success(content, {
    id: WORKSPACE_STATUS_TOAST_ID,
    duration: 4500 + toastTick,
  });
}
