import { createContext, useContext, useState, useEffect } from 'react'
import { loggedIn } from '../outbox'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [token, setToken] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const saved = localStorage.getItem('durante_tech_token')
    const savedUser = localStorage.getItem('durante_tech_user')
    if (saved && savedUser) {
      try {
        // Check if token is expired
        const payload = JSON.parse(atob(saved.split('.')[1]))
        // With no signal, an expired sign-in still opens the app (updates are
        // saved on the phone); it asks to sign in again once there is signal.
        if (payload.exp * 1000 > Date.now() || !navigator.onLine) {
          setToken(saved)
          setUser(JSON.parse(savedUser))
        } else {
          localStorage.removeItem('durante_tech_token')
          localStorage.removeItem('durante_tech_user')
        }
      } catch {
        localStorage.removeItem('durante_tech_token')
        localStorage.removeItem('durante_tech_user')
      }
    }
    setLoading(false)
  }, [])

  function login(tokenVal, userVal) {
    setToken(tokenVal)
    setUser(userVal)
    localStorage.setItem('durante_tech_token', tokenVal)
    localStorage.setItem('durante_tech_user', JSON.stringify(userVal))
    loggedIn() // send anything saved on the phone
  }

  function logout() {
    setToken(null)
    setUser(null)
    localStorage.removeItem('durante_tech_token')
    localStorage.removeItem('durante_tech_user')
  }

  return (
    <AuthContext.Provider value={{ user, token, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
