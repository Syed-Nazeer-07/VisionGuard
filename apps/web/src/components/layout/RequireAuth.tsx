import { useState, useEffect } from 'react'
import { Navigate, Outlet, useLocation, Link } from 'react-router-dom'
import { useAuthStore } from '../../store/auth'
import { Loader2, RefreshCw } from 'lucide-react'

export function RequireAuth() {
  const session = useAuthStore(state => state.session)
  const initialized = useAuthStore(state => state.initialized)
  const location = useLocation()
  const [isStalled, setIsStalled] = useState(false)

  useEffect(() => {
    if (initialized) return
    const timer = setTimeout(() => {
      setIsStalled(true)
    }, 4500)
    return () => clearTimeout(timer)
  }, [initialized])

  if (!initialized) {
    return (
      <div className="flex-1 min-h-[50vh] flex flex-col items-center justify-center p-6 text-center">
        <div className="inline-flex items-center gap-2 text-[var(--vg-subtext)] text-sm font-medium">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading your workspace…</span>
        </div>
        {isStalled && (
          <div className="mt-4 flex items-center gap-3 text-xs text-slate-600">
            <span>Taking longer than expected?</span>
            <button
              onClick={() => {
                // Reloading retries real Supabase session restoration. Marking
                // initialized=true would incorrectly bypass verification.
                window.location.reload()
              }}
              className="vg-text-link font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Reload
            </button>
            <Link
              to="/login"
              state={{ from: location }}
              className="vg-text-link underline"
            >
              Sign in
            </Link>
          </div>
        )}
      </div>
    )
  }

  if (!session) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  return <Outlet />
}
