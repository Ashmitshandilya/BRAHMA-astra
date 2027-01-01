import '@fontsource-variable/anek-latin/wdth.css';
import '@fontsource-variable/anek-devanagari/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import './styles/base.css';
import './styles/parts.css';
import './styles/hub.css';
import './styles/talk.css';
import './styles/pages.css';
import './styles/call.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);
