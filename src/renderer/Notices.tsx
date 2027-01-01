import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { go, hush, useBrahma } from './state';
import { IconButton } from './ui/controls';

/** Short words about something that worked or didn't, in the corner, for a moment. */
export function Notices() {
  const notices = useBrahma((state) => state.notices);
  return (
    <div className="notices" aria-live="polite">
      <AnimatePresence>
        {notices.map(({ id, title, fix, tone, action }) => (
          <motion.div
            key={id}
            layout
            className="notice"
            data-tone={tone}
            initial={{ opacity: 0, x: 30 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 30 }}
            transition={{ type: 'spring', bounce: 0.15, duration: 0.45 }}
          >
            <div>
              <b>{title}</b>
              <p>{fix}</p>
              {action === 'brain' && (
                <button type="button" className="link" onClick={() => go({ page: 'settings' })}>
                  Choose another brain
                </button>
              )}
            </div>
            <IconButton label="Close" onClick={() => hush(id)}>
              <X size={15} />
            </IconButton>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
