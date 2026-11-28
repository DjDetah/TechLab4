import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// BLOCCO DI EMERGENZA QUOTA FIRESTORE:
// Impedisce il montaggio dell'app (e ogni query automatiche)
// sugli indirizzi dedicati alle tre VideoWall.
// Non rimuovere finche' non sono verificate quote e regole.
const view = new URLSearchParams(window.location.search).get('view')
const wallSuspended = ['videowall', 'videowall2', 'videowall3'].includes(view)

createRoot(document.getElementById('root')).render(
  wallSuspended ? (
    <main style={{
      minHeight: '100vh', background: '#0f172a', color: '#e2e8f0',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: '32px', textAlign: 'center', fontFamily: 'system-ui, sans-serif'
    }}>
      <section style={{maxWidth: 680}}>
        <h1 style={{fontSize: '2rem', marginBottom: 12}}>VideoWall temporaneamente sospesa</h1>
        <p>Per proteggere le quote Firestore, i pannelli VideoWall sono stati disattivati.</p>
        <p>Questa schermata non esegue letture dal database. La gestione ordinaria di TechLab rimane disponibile.</p>
        <p style={{fontSize: '0.9rem', opacity: 0.75}}>Non riaprire anteprime VideoWall finche' non sara' completata la verifica dei consumi.</p>
      </section>
    </main>
  ) : (
    <StrictMode><App /></StrictMode>
  )
)
