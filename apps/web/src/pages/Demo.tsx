import { Link } from 'react-router-dom'
import { ThemeControl } from '../components/theme/ThemeControl'
import RealtimeAnalyze from './RealtimeAnalyze'
import '../styles/workspace.css'
import '../styles/workspace-theme.css'
import '../styles/workspace-responsive.css'
import '../styles/product-experience.css'
import '../styles/appearance.css'
import '../styles/app.css'
import '../styles/demo.css'

export default function Demo() {
  return <div className="vg-shell vg-demo">
    <header className="vg-demo-bar vg-product-topbar">
      <Link to="/" className="vg-demo-brand" aria-label="VisionGuard homepage">
        <img src="/brand-mark.svg?v=20261111" alt="" width={32} height={32}/> VisionGuard
      </Link>
      <div className="vg-demo-actions">
        <ThemeControl/>
        <Link to="/register" className="vg-primary">Create account</Link>
      </div>
    </header>
    <main className="vg-main-scroll">
      <RealtimeAnalyze demo/>
    </main>
  </div>
}
