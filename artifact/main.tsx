import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import '../src/style.css'
import './extra.css'
createRoot(document.getElementById('root')!).render(<App />)
