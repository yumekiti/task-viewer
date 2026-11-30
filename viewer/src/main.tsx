import './fonts.css'
import './index.css'
import { IconContext } from '@phosphor-icons/react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IconContext.Provider value={{ size: '1em', weight: 'regular' }}>
      <App />
    </IconContext.Provider>
  </StrictMode>,
)
