import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import NewForm from './NewForm'

// Live 12/6/2026: the form with the equipment-on-rent lookup (NewForm) is the
// main form at every path. The previous form stays at /old as a fallback.
const Page = window.location.pathname.replace(/\/+$/, '').endsWith('/old') ? App : NewForm
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Page />
  </React.StrictMode>
)
