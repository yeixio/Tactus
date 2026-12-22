import { createRoot } from 'react-dom/client'
import { Player } from './Player'
import './player.css'

// Another song link opened in the same tab only changes the part after "#".
window.addEventListener('hashchange', () => location.reload())
createRoot(document.getElementById('root')!).render(<Player />)
