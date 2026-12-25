import { boot } from './native.ts';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope/wght.css';
import './styles.css';
import { App } from './App.tsx';

const root = createRoot(document.getElementById('root')!);
boot().then(
  () => root.render(<App />),
  () => root.render(<p className="boot-error">Luma verileri okunamadı. Uygulamayı kapatıp yeniden açın.</p>),
);
