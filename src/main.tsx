import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import './styles.css'
import './glass/glass.css'
import { installPress, installSprings } from './glass/motion'
import { App } from './App'
import { listenForBack } from './lib/back'
import { boot } from './lib/store'

listenForBack()
installSprings()
installPress()
boot()
createRoot(document.getElementById('root')!).render(<App />)
