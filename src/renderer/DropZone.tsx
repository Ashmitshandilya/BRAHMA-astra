import { useEffect, useState } from 'react';
import { take } from './Composer';
import { channelOf, draftKey, useAgent, useBrahma } from './state';

/** The whole window catches files. They go to whoever its owner is talking to. */
export function DropZone() {
  const place = useBrahma((state) => state.place);
  const agent = useAgent(channelOf(place));
  const [over, setOver] = useState(false);
  const open = place.page === 'hub' || place.page === 'agent';

  useEffect(() => {
    let depth = 0;
    const holdsFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;
    const enter = (event: DragEvent) => {
      if (holdsFiles(event)) setOver(++depth > 0);
    };
    const leave = (event: DragEvent) => {
      if (holdsFiles(event)) setOver(--depth > 0);
    };
    const hover = (event: DragEvent) => {
      event.preventDefault(); // Without this the window would open the file instead.
      if (event.dataTransfer) event.dataTransfer.dropEffect = open ? 'copy' : 'none';
    };
    const drop = (event: DragEvent) => {
      event.preventDefault();
      depth = 0;
      setOver(false);
      if (open && event.dataTransfer) void take(draftKey(place), event.dataTransfer.files);
    };
    const listeners = { dragenter: enter, dragleave: leave, dragover: hover, drop };
    for (const [name, listener] of Object.entries(listeners)) window.addEventListener(name, listener as EventListener);
    return () => {
      for (const [name, listener] of Object.entries(listeners)) window.removeEventListener(name, listener as EventListener);
    };
  }, [place, open]);

  if (!over || !open) return null;
  return (
    <div className="drop-zone">
      <p>Drop it to hand it to {agent?.name ?? 'Brahma'}</p>
      <small>A folder becomes the place to work in</small>
    </div>
  );
}
