import axios from 'axios'

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ? `${import.meta.env.VITE_API_URL}/api` : '/api',
})

// Attach JWT token to every request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('durante_tech_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// Handle 401 — auto logout
api.interceptors.response.use(
  (res) => res,
  (err) => {
    // The offline outbox handles its own 401 (keeps the saved updates and asks
    // the tech to sign in again), so those requests don't log out here.
    if (err.response?.status === 401 && !err.config?.__outbox) {
      localStorage.removeItem('durante_tech_token')
      localStorage.removeItem('durante_tech_user')
      window.location.href = '/'
    }
    return Promise.reject(err)
  }
)

export default api
