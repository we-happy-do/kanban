'use client';

import { useSyncExternalStore } from 'react';
const subscribe = () => () => {};
const ready = () => true;
const server = () => false;
export function LocalTime({ value }: { value: string }) {
  const browser = useSyncExternalStore(subscribe, ready, server);
  return (
    <time dateTime={value} title={value}>
      {browser ? new Date(value).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'medium' }) : value}
    </time>
  );
}
