import { Download, Maximize2, MessageSquareText, Mic, MicOff, PhoneOff } from 'lucide-react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { brahma } from '../bridge';
import { attempt, threadOf, useBrahma } from '../state';
import { Approvals } from '../hub/Approvals';
import { Button, IconButton } from '../ui/controls';
import { Call as LiveCall, levels, type Phase, useCall } from './useCall';

const hangUp = () => useBrahma.setState({ calling: undefined });

/** Talking to Brahma out loud: the whole window, or a small bar while its owner looks around. */
export function CallScreen() {
  const calling = useBrahma((state) => state.calling);
  const ready = useBrahma((state) => state.voice.state === 'ready');
  return <AnimatePresence>{calling && (ready ? <OnCall key="call" small={calling === 'small'} /> : <FirstCall key="first" />)}</AnimatePresence>;
}

function OnCall({ small }: { small: boolean }) {
  const call = useRef<LiveCall>(undefined);
  const [attempts, setAttempts] = useState(0);
  const muted = useCall((state) => state.muted);
  useEffect(() => {
    const { place } = useBrahma.getState();
    const live = new LiveCall(place.page === 'hub' ? threadOf(place) : undefined);
    call.current = live;
    return () => live.end();
  }, [attempts]);

  // Hanging up is heard at once. Only the picture takes a moment to fade.
  const present = useIsPresent();
  useEffect(() => {
    if (!present) call.current?.end();
  }, [present]);

  const mute = () => call.current?.mute(!muted);
  useEffect(() => {
    if (small) return;
    const press = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open], :popover-open')) return;
      if (event.key === 'Escape') useBrahma.setState({ calling: useCall.getState().problem ? undefined : 'small' });
      else if (event.key.toLowerCase() === 'm' && !(event.target as HTMLElement).closest('input, textarea')) mute();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [small, muted]);

  return small ? <Small muted={muted} onMute={mute} /> : <Full muted={muted} onMute={mute} onAgain={() => setAttempts((n) => n + 1)} />;
}

const WORDS: Record<Phase, string> = {
  connecting: 'Calling Brahma',
  listening: 'Listening',
  hearing: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
};

function Full({ muted, onMute, onAgain }: { muted: boolean; onMute: () => void; onAgain: () => void }) {
  const phase = useCall((state) => state.phase);
  const problem = useCall((state) => state.problem);
  return (
    <motion.section className="call" aria-label="Call with Brahma" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }}>
      <div className="call-foot">
        <Approvals />
        {problem ? (
          <div className="call-words">
            <h2>{problem.title}</h2>
            <p>{problem.fix}</p>
            {problem.reason && <small>{problem.reason}</small>}
            <div className="row">
              <Button look="main" onClick={onAgain}>
                Call again
              </Button>
              <Button look="plain" onClick={hangUp}>
                Back
              </Button>
            </div>
          </div>
        ) : (
          <>
            <Captions />
            <div className="call-bar" data-phase={phase}>
              <IconButton label="Look around while you talk" onClick={() => useBrahma.setState({ calling: 'small' })}>
                <MessageSquareText size={20} />
              </IconButton>
              <span className="call-state">
                <Wave phase={phase} muted={muted} />
                <span>{muted ? 'Muted' : WORDS[phase]}</span>
                <Clock />
              </span>
              <IconButton label={muted ? 'Unmute' : 'Mute'} data-muted={muted} onClick={onMute}>
                {muted ? <MicOff size={20} /> : <Mic size={20} />}
              </IconButton>
              <IconButton label="Hang up" className="hang-up" onClick={hangUp}>
                <PhoneOff size={20} />
              </IconButton>
            </div>
          </>
        )}
      </div>
    </motion.section>
  );
}

/** What is being said, as it is said. Brahma's words light up one by one. */
function Captions() {
  const mine = useCall((state) => state.mine);
  const line = useCall((state) => state.line);
  const phase = useCall((state) => state.phase);
  const quiet = !mine && !line;
  return (
    <div className="call-words" aria-live="polite">
      {mine ? (
        <p className="mine-said" key="mine">
          {mine}
        </p>
      ) : line ? (
        <Line key={line.id} {...line} />
      ) : (
        quiet && <p className="mine-said">{phase === 'connecting' ? '' : 'Go ahead, I’m listening.'}</p>
      )}
    </div>
  );
}

function Line({ text, seconds }: { text: string; seconds: number }) {
  const words = text.split(' ');
  let said = 0;
  return (
    <p className="line-said">
      {words.map((word, i) => {
        const delay = (said / text.length) * seconds;
        said += word.length + 1;
        return (
          <span key={i} style={{ animationDelay: `${delay.toFixed(2)}s` }}>
            {word}{' '}
          </span>
        );
      })}
    </p>
  );
}

const BARS = [0.5, 0.8, 1, 0.72, 0.45];

/** Five small bars that move with whoever is speaking. */
function Wave({ phase, muted }: { phase: Phase; muted: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const bars = [...box.current!.children] as HTMLElement[];
    let turn = 0;
    const move = (time: number) => {
      turn = requestAnimationFrame(move);
      const level = phase === 'speaking' ? levels.brahma : levels.mine;
      bars.forEach((bar, i) => {
        const sway = 0.65 + 0.35 * Math.sin(time / 110 + i * 1.7);
        bar.style.transform = `scaleY(${(0.16 + Math.min(1, level * 1.5) * BARS[i]! * sway * 0.84).toFixed(3)})`;
      });
    };
    turn = requestAnimationFrame(move);
    return () => cancelAnimationFrame(turn);
  }, [phase]);
  return (
    <span className="wave" ref={box} data-phase={phase} data-muted={muted} aria-hidden>
      {BARS.map((_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

function Clock() {
  const since = useCall((state) => state.since);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return <time>{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</time>;
}

/** The call goes on in the corner while its owner reads a plan or a report. */
function Small({ muted, onMute }: { muted: boolean; onMute: () => void }) {
  const phase = useCall((state) => state.phase);
  const problem = useCall((state) => state.problem);
  return (
    <motion.div className="call-small" role="region" aria-label="Call with Brahma" initial={{ opacity: 0, y: -14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -14 }}>
      <Wave phase={phase} muted={muted} />
      <span>{problem ? problem.title : muted ? 'Muted' : WORDS[phase]}</span>
      {!problem && (
        <>
          <Clock />
          <IconButton label={muted ? 'Unmute' : 'Mute'} tip="below" onClick={onMute}>
            {muted ? <MicOff size={16} /> : <Mic size={16} />}
          </IconButton>
        </>
      )}
      <IconButton label="Back to the call" tip="below" onClick={() => useBrahma.setState({ calling: 'open' })}>
        <Maximize2 size={15} />
      </IconButton>
      <IconButton label="Hang up" tip="below" className="hang-up" onClick={hangUp}>
        <PhoneOff size={15} />
      </IconButton>
    </motion.div>
  );
}

/** The voice lives on this PC, so it has to be fetched once. Nothing is fetched before its owner says so. */
function FirstCall() {
  const { state, progress, megabytes, detail } = useBrahma((now) => now.voice);
  const installing = state === 'installing';
  useEffect(() => {
    const press = ({ key }: KeyboardEvent) => key === 'Escape' && hangUp();
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, []);
  return (
    <motion.section className="call" aria-label="Call Brahma" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }}>
      <div className="call-foot">
        <div className="call-words">
          <h2>{installing ? 'Getting the voice' : 'Brahma needs its voice first'}</h2>
          <p>
            {state === 'failed'
              ? detail
              : installing
                ? 'The call starts by itself as soon as it is here.'
                : `One free download of ${megabytes} MB. After that it works on this PC alone: nothing you say is sent anywhere to be turned into text.`}
          </p>
          {installing && (
            <div className="progress" role="progressbar" aria-valuenow={Math.round(progress * 100)} style={{ '--share': progress } as CSSProperties}>
              <i />
              <span>
                {Math.round(progress * megabytes)} of {megabytes} MB
              </span>
            </div>
          )}
          <div className="row">
            {installing ? (
              <Button onClick={hangUp}>Look around meanwhile</Button>
            ) : (
              <Button look="main" icon={<Download size={17} />} onClick={() => void attempt(brahma.installVoice())}>
                {state === 'failed' ? 'Try the download again' : 'Download the voice'}
              </Button>
            )}
            <Button look="plain" onClick={() => (installing && void attempt(brahma.removeVoice()), hangUp())}>
              {installing ? 'Stop the download' : 'Not now'}
            </Button>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
