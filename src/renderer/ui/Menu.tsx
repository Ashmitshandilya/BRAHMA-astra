import { type KeyboardEvent, type MouseEvent, type ReactNode, useId, useState } from 'react';

interface MenuProps {
  /** What the button does, for people who can't see its picture. */
  label: string;
  face: ReactNode;
  className?: string;
  side?: 'above' | 'below';
  align?: 'start' | 'end';
  tip?: boolean;
  children: ReactNode;
}

/** A button that opens a small panel next to it. Choosing an item, clicking elsewhere or pressing Escape closes it. */
export function Menu({ label, face, className = '', side = 'above', align = 'start', tip, children }: MenuProps) {
  const id = useId();
  const anchor = `--${id.replace(/\W/g, '')}`;
  const [open, setOpen] = useState(false);

  const choose = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('.menu-item')) event.currentTarget.hidePopover();
  };
  const walk = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('.menu-item:not(:disabled)')];
    items.at((items.indexOf(document.activeElement as HTMLElement) + step) % items.length)?.focus();
  };

  return (
    <>
      <button
        type="button"
        className={className}
        popoverTarget={id}
        aria-label={label}
        aria-expanded={open}
        style={{ anchorName: anchor }}
        {...(tip && { 'data-tip': label, 'data-tip-side': side })}
      >
        {face}
      </button>
      <div
        id={id}
        popover="auto"
        role="menu"
        className="menu"
        data-side={side}
        data-align={align}
        style={{ positionAnchor: anchor }}
        onToggle={(event) => setOpen(event.newState === 'open')}
        onClick={choose}
        onKeyDown={walk}
      >
        {open && children}
      </div>
    </>
  );
}

interface ItemProps {
  icon?: ReactNode;
  title: string;
  note?: string;
  chosen?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onChoose: () => void;
}

export function Item({ icon, title, note, chosen, danger, disabled, onChoose }: ItemProps) {
  return (
    <button type="button" role="menuitem" className="menu-item" data-danger={danger} aria-current={chosen} disabled={disabled} onClick={onChoose}>
      {icon && <span className="menu-icon">{icon}</span>}
      <span className="menu-words">
        <span>{title}</span>
        {note && <small>{note}</small>}
      </span>
      {chosen && <span className="menu-chosen" aria-hidden />}
    </button>
  );
}
