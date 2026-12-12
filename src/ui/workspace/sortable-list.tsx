'use client';

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
  type KeyboardSensorProps,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';

type SortableListContextValue = {
  disabled: boolean;
};

const SortableListContext = createContext<SortableListContextValue>({ disabled: false });

type SortableRowContextValue = {
  handleLabel: string;
  disabled: boolean;
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners;
  setActivatorNodeRef: (element: HTMLElement | null) => void;
};

const SortableRowContext = createContext<SortableRowContextValue | null>(null);

export type SortableListProps<T> = {
  items: readonly T[];
  getId: (item: T) => string;
  onReorder: (orderedIds: string[]) => void;
  disabled?: boolean;
  as?: 'ul' | 'ol' | 'div';
  className?: string;
  'aria-label'?: string;
  children: (orderedItems: T[]) => ReactNode;
};

/**
 * KeyboardSensor adapter for inline sortable lists rendered inside Base UI
 * Dialog/Sheet portals:
 * 1. Base UI's DialogPopup stops propagation of Arrow keys in bubble phase
 *    (DialogPopup.mjs), which prevents @dnd-kit/core's bubble-phase document
 *    keydown listener from ever seeing ArrowUp/ArrowDown. Registering the
 *    sensor's keydown listener in capture phase restores full keyboard sorting.
 * 2. Without a fixed DragOverlay, KeyboardSensor's scroll-only branch shifts
 *    the active item and siblings together with zero relative movement
 *    (dnd-kit#881). Passing empty scrollableAncestors ensures ArrowUp/ArrowDown
 *    moves immediately.
 */
const activeKeyboardSensors = new Set<{ getNode: () => HTMLElement | null; cleanup: () => void }>();
const ARROW_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

class InlineKeyboardSensor extends KeyboardSensor {
  constructor(props: KeyboardSensorProps) {
    let attachTimer: ReturnType<typeof setTimeout> | null = null;
    const targetDoc = props.event.target instanceof Node ? (props.event.target.ownerDocument ?? document) : document;
    let captureHandler: ((event: KeyboardEvent) => void) | null = null;

    const cleanup = () => {
      activeKeyboardSensors.delete(entry);
      if (attachTimer !== null) {
        clearTimeout(attachTimer);
        attachTimer = null;
      }
      if (captureHandler) {
        targetDoc.removeEventListener('keydown', captureHandler, true);
        captureHandler = null;
      }
    };
    const entry = { getNode: () => props.activeNode.node.current, cleanup };
    activeKeyboardSensors.add(entry);

    super({
      ...props,
      context: {
        get current() {
          return { ...props.context.current, scrollableAncestors: [] };
        },
      },
      onEnd() {
        cleanup();
        props.onEnd();
      },
      onCancel() {
        cleanup();
        props.onCancel();
      },
    });

    const baseKeyDown = (this as unknown as { handleKeyDown: (event: KeyboardEvent) => void }).handleKeyDown;
    captureHandler = (event: KeyboardEvent) => {
      // If the dragged node was unmounted (e.g. popover closed by clicking outside),
      // clean up without swallowing the user's next keydown event.
      const activeEl = props.activeNode.node.current;
      if (!activeEl || !activeEl.isConnected) {
        cleanup();
        return;
      }
      // Stop the event from also reaching KeyboardSensor's own bubble listener
      event.stopPropagation();
      baseKeyDown(event);
      if (ARROW_KEYS.has(event.code)) {
        requestAnimationFrame(() => {
          props.activeNode.node.current?.scrollIntoView({ block: 'nearest' });
        });
      }
    };
    attachTimer = setTimeout(() => {
      attachTimer = null;
      if (captureHandler) {
        targetDoc.addEventListener('keydown', captureHandler, true);
      }
    }, 0);
  }
}

export function SortableList<T>({
  items,
  getId,
  onReorder,
  disabled = false,
  as: Container = 'ul',
  className,
  'aria-label': ariaLabel,
  children,
}: SortableListProps<T>) {
  const dndId = useId();
  const baseKey = items.map(getId).join('|');
  const [optimistic, setOptimistic] = useState<{ baseKey: string; orderedIds: string[] } | null>(null);
  const [prevDisabled, setPrevDisabled] = useState(disabled);

  if (prevDisabled !== disabled) {
    setPrevDisabled(disabled);
    if (prevDisabled && !disabled && optimistic !== null) {
      setOptimistic(null);
    }
  }

  const displayItems = useMemo(() => {
    if (!optimistic || optimistic.baseKey !== baseKey) {
      return [...items];
    }
    const byId = new Map(items.map((item) => [getId(item), item]));
    const ordered: T[] = [];
    for (const id of optimistic.orderedIds) {
      const found = byId.get(id);
      if (found) ordered.push(found);
    }
    return ordered.length === items.length ? ordered : [...items];
  }, [baseKey, getId, items, optimistic]);

  const itemIds = useMemo(() => displayItems.map(getId), [displayItems, getId]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(InlineKeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function handleDragEnd(event: DragEndEvent) {
    if (disabled) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = itemIds.indexOf(String(active.id));
    const newIndex = itemIds.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;
    const nextIds = arrayMove(itemIds, oldIndex, newIndex);
    setOptimistic({ baseKey, orderedIds: nextIds });
    onReorder(nextIds);
  }

  const listContext = useMemo(() => ({ disabled }), [disabled]);

  useEffect(
    () => () => {
      for (const entry of [...activeKeyboardSensors]) {
        const el = entry.getNode();
        if (!el || !el.isConnected) {
          entry.cleanup();
        }
      }
    },
    [],
  );

  return (
    <SortableListContext.Provider value={listContext}>
      <DndContext id={dndId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
          <Container className={className} aria-label={ariaLabel}>
            {children(displayItems)}
          </Container>
        </SortableContext>
      </DndContext>
    </SortableListContext.Provider>
  );
}

export type SortableHandleProps = {
  className?: string;
};

export function SortableHandle({ className }: SortableHandleProps) {
  const ctx = useContext(SortableRowContext);
  if (!ctx) return null;
  const { handleLabel, disabled, attributes, listeners, setActivatorNodeRef } = ctx;

  return (
    <button
      ref={setActivatorNodeRef}
      type="button"
      className={cn(
        'inline-flex h-6 w-6 shrink-0 touch-none items-center justify-center rounded-sm border border-transparent bg-transparent p-0 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-tint disabled:cursor-not-allowed disabled:opacity-40',
        !disabled && 'cursor-grab active:cursor-grabbing',
        className,
      )}
      disabled={disabled}
      {...attributes}
      {...(disabled ? {} : listeners)}
      aria-label={handleLabel}
      tabIndex={disabled ? -1 : attributes.tabIndex}
    >
      <GripVertical size={14} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

export type SortableRowProps = Omit<HTMLAttributes<HTMLElement>, 'id'> & {
  id: string;
  handleLabel: string;
  disabled?: boolean;
  as?: 'li' | 'div';
  customHandle?: boolean;
  handleClassName?: string;
  children: ReactNode;
};

export function SortableRow({
  id,
  handleLabel,
  disabled: rowDisabled,
  as: Element = 'li',
  customHandle = false,
  handleClassName,
  className,
  style,
  children,
  ...rest
}: SortableRowProps) {
  const { disabled: listDisabled } = useContext(SortableListContext);
  const disabled = Boolean(listDisabled || rowDisabled);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled,
  });

  const mergedStyle: CSSProperties = {
    ...style,
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const rowContext = useMemo(
    () => ({ handleLabel, disabled, attributes, listeners, setActivatorNodeRef }),
    [attributes, disabled, handleLabel, listeners, setActivatorNodeRef],
  );

  return (
    <SortableRowContext.Provider value={rowContext}>
      <Element
        ref={setNodeRef}
        style={mergedStyle}
        data-dragging={isDragging ? 'true' : undefined}
        className={cn(isDragging && 'relative z-10 opacity-90 shadow-sm', className)}
        {...rest}
      >
        {!customHandle && <SortableHandle className={handleClassName} />}
        {children}
      </Element>
    </SortableRowContext.Provider>
  );
}
