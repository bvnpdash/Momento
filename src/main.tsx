import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import './styles.css'
import { App } from './App'
import { listenForBack } from './lib/back'
import { boot } from './lib/store'

listenForBack()
boot()
createRoot(document.getElementById('root')!).render(<App />)
