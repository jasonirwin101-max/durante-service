import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import NewForm from './NewForm'

// /new = test version with the equipment-on-rent lookup (12/4/2026).
// Every other path is the regular form, unchanged.
const Page = window.location.pathname.replace(/\/+$/, '').endsWith('/new') ? NewForm : App
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Page />
  </React.StrictMode>
)
