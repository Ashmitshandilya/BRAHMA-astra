import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { type CSSProperties, useEffect, useState } from 'react';
import { AddAgent } from './agents/AddAgent';
import { AgentPage } from './agents/AgentPage';
import { Tending } from './agents/Tending';
import { Backdrop } from './Backdrop';
import { CallScreen } from './call/Call';
import { DropZone } from './DropZone';
import { Approvals } from './hub/Approvals';
import { Hub } from './hub/Hub';
import { Intro } from './Intro';
import { BAR, columnFor, SIDE, useWidth } from './layout';
import { Library } from './library/Library';
import { Notices } from './Notices';
import { Settings } from './settings/Settings';
import { Sidebar } from './Sidebar';
import { type Place, useBrahma } from './state';
import { LogoParts } from './ui/Logo';
import { Question } from './ui/Question';

export function App() {
  const place = useBrahma((state) => state.place);
  const calm = useBrahma((state) => state.settings.motion === 'calm');
  const introSeen = useBrahma((state) => state.settings.introSeen);
  const tending = useBrahma((state) => state.tending);
  const onCall = useBrahma((state) => state.calling === 'open');
  const [bloomed, setBloomed] = useState(false);
  const width = useWidth();

  useEffect(() => {
    document.documentElement.dataset.motion = calm ? 'calm' : 'full';
  }, [calm]);

  const sizes = { '--side': `${SIDE}px`, '--bar': `${BAR}px`, '--column': `${columnFor(width)}px` } as CSSProperties;
  return (
    <MotionConfig reducedMotion={calm ? 'always' : 'user'}>
      <LogoParts />
      <Backdrop intro={introSeen ? undefined : bloomed ? 'open' : 'bud'} />
      <div className="app" style={sizes}>
        <div className="title-bar drag" />
        {introSeen ? (
          <div className="desk" inert={onCall} data-away={onCall}>
            <Sidebar />
            <main>
              <Page place={place} />
            </main>
          </div>
        ) : (
          <Intro onBloom={() => setBloomed(true)} />
        )}
        <CallScreen />
        <DropZone />
        <Notices />
        {tending && <Tending key={tending.id} {...tending} />}
        <Question />
      </div>
    </MotionConfig>
  );
}

function Page({ place }: { place: Place }) {
  if (place.page === 'hub') return <Hub place={place} />;
  if (place.page === 'agent') return <AgentPage key={place.id} place={place} />;
  return (
    <>
      <AnimatePresence mode="wait">
        <motion.div key={place.page} className="scroll" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
          {place.page === 'add' ? <AddAgent keys={place.keys} /> : place.page === 'library' ? <Library /> : <Settings />}
        </motion.div>
      </AnimatePresence>
      <Approvals />
    </>
  );
}
