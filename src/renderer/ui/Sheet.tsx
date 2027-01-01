import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { Notices } from '../Notices';
import { IconButton } from './controls';

interface Props {
  label: string;
  /** 'side' slides in from the right. 'middle' asks something in the centre of the window. */
  at?: 'side' | 'middle';
  onClose: () => void;
  children: ReactNode;
}

/** A panel over everything else. The rest of the window waits until it is closed, so what there is to say is said in here too. */
export function Sheet({ label, at = 'side', onClose, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog
      ref={dialog}
      className="sheet"
      data-at={at}
      aria-label={label}
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
    >
      <div className="sheet-body">
        {at === 'side' && (
          <IconButton label="Close" tip="below" className="sheet-close" onClick={() => dialog.current!.close()}>
            <X />
          </IconButton>
        )}
        {children}
      </div>
      {at === 'side' && <Notices />}
    </dialog>
  );
}
