import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, ChevronRight, Film, Menu, Monitor, Video, X } from 'lucide-react';
import { ThemeControl } from '../components/theme/ThemeControl';
import { RecordedScene } from '../components/landing/RecordedScene';
import './Landing.css';

const sections = [
  { id: 'platform', label: 'Product' },
  { id: 'capabilities', label: 'Capabilities' },
  { id: 'workflow', label: 'Workflow' },
];

function Brand() {
  return <a href="/" className="vgn-brand" aria-label="VisionGuard homepage">
    <img src="/brand-mark.svg?v=20261111" alt="" width="34" height="34"/>
    <span>VisionGuard</span>
  </a>;
}

export function Landing() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [active, setActive] = useState('');
  const [scrolled, setScrolled] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const marker = (headerRef.current?.getBoundingClientRect().height ?? 68) + 64;
      const reached = sections.filter(item => (document.getElementById(item.id)?.getBoundingClientRect().top ?? Infinity) <= marker);
      setActive(reached.at(-1)?.id ?? '');
      setScrolled(window.scrollY > 12);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMobileOpen(false);
      menuRef.current?.focus();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [mobileOpen]);

  const sectionLinks = sections.map(({ id, label }) => <a key={id} href={'#' + id}
    aria-current={active === id ? 'location' : undefined} onClick={() => setMobileOpen(false)}>{label}</a>);

  return <div className="vgn">
    <a href="#main" className="vgn-skip">Skip to content</a>
    <header ref={headerRef} className="vgn-header" data-scrolled={scrolled}>
      <nav className="vgn-shell vgn-nav" aria-label="Primary navigation">
        <Brand/>
        <div className="vgn-nav-links">{sectionLinks}</div>
        <div className="vgn-nav-tools">
          <ThemeControl expanded/>
          <div className="vgn-nav-actions">
            <a className="vgn-sign-in" href="/login">Sign in</a>
            <a className="vgn-button vgn-button-accent" href="/register">Get started <ArrowUpRight size={16}/></a>
          </div>
          <button type="button" ref={menuRef} className="vgn-menu-button" aria-expanded={mobileOpen}
            aria-controls="vgn-mobile-navigation" aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'}
            onClick={() => setMobileOpen(value => !value)}>{mobileOpen ? <X size={21}/> : <Menu size={21}/>}</button>
        </div>
      </nav>
      {mobileOpen && <nav className="vgn-mobile-navigation" id="vgn-mobile-navigation" aria-label="Mobile navigation">
        {sectionLinks}
        <a href="/login">Sign in <ChevronRight size={16}/></a>
        <a href="/register">Get started <ArrowUpRight size={16}/></a>
      </nav>}
    </header>

    <main id="main">
      <section className="vgn-hero vgn-shell">
        <div className="vgn-hero-content">
          <h1>Every vehicle, tracked.</h1>
          <div>
            <p>VisionGuard finds cars, trucks, buses and motorcycles in live cameras and recorded video, and follows each one until it leaves the picture. It runs in your browser.</p>
            <div className="vgn-hero-actions">
              <a href="/register" className="vgn-button vgn-button-accent">Get started <ArrowUpRight size={17}/></a>
              <a href="/demo" className="vgn-button vgn-button-line">Try it without an account</a>
            </div>
          </div>
        </div>
        <RecordedScene/>
      </section>

      <section className="vgn-section vgn-shell" id="platform">
        <div className="vgn-product-showcase">
          <h2>What you get from a traffic camera.</h2>
          <div className="vgn-feature-strip" aria-label="Analysis capabilities">
            <div><h3>Vehicle detection</h3><p>A box and a type for each car, truck, bus and motorcycle.</p></div>
            <div><h3>Movement tracking</h3><p>Each vehicle keeps its number while it is in the picture, and shows as moving or stopped.</p></div>
            <div><h3>Structured findings</h3><p>Every session is saved with its counts, so you can return to it and export it.</p></div>
          </div>
          <a href="/register" className="vgn-text-action">Open the workspace <ArrowRight size={16}/></a>
        </div>
      </section>

      <section className="vgn-section vgn-band" id="capabilities">
        <div className="vgn-shell">
          <article className="vgn-shot">
            <div><h2>Four live cameras on one screen.</h2><p>Pick from public traffic cameras. All four are analysed side by side, and any one opens full screen.</p></div>
            <img src="/imagery/screen-live-monitoring.webp" width="1600" height="1209" loading="lazy" alt="Live monitoring page with four traffic cameras and a labelled box on each vehicle"/>
          </article>
          <article className="vgn-shot">
            <div><h2>One video, up close.</h2><p>Upload a recording and see every vehicle listed beside it. Seek, slow it down, and carry on where you left off.</p></div>
            <img src="/imagery/screen-live-analysis.webp" width="1600" height="932" loading="lazy" alt="Live analysis page with a motorway video, labelled vehicles and a count per type"/>
          </article>
          <div className="vgn-source-grid">
            <article><Film aria-hidden="true"/><h3>Recorded video</h3><p>Open a file from your device.</p></article>
            <article><Video aria-hidden="true"/><h3>Live camera</h3><p>Use a camera connected to your device.</p></article>
            <article><Monitor aria-hidden="true"/><h3>Browser tab</h3><p>Share a tab and analyse the video playing in it.</p></article>
          </div>
          <p className="vgn-credit">Camera pictures: Iowa DOT, CC BY 4.0. Motorway: Kathinka Engels, CC BY 4.0.</p>
        </div>
      </section>

      <section className="vgn-section vgn-shell" id="workflow">
        <h2>From footage to report.</h2>
        <ol className="vgn-workflow">
          <li><h3>Choose a source</h3><p>Upload a recording, or start with the included motorway clip.</p></li>
          <li><h3>Watch the scene</h3><p>Vehicles are boxed, numbered and counted as the video plays.</p></li>
          <li><h3>Share your findings</h3><p>Download a summary PDF or the detailed records.</p></li>
        </ol>
      </section>

      <section className="vgn-section vgn-shell vgn-sides">
        <div id="records">
          <h2>You decide what a flag means.</h2>
          <p>Review flagged observations, then mark them reviewed, dismiss them or reopen them. A flag is a prompt to look again, not proof of an offence.</p>
          <p>Session summaries download as PDF or CSV, and review records as CSV.</p>
        </div>
        <div id="technology">
          <h2>Your footage stays with you.</h2>
          <p>YOLO11s and the vehicle tracking run on your device. Recordings are not uploaded for detection.</p>
          <p>Cloud video backup requires explicit upload. Session details are saved to your account, without the video.</p>
        </div>
      </section>

      <section className="vgn-faq vgn-section vgn-band" id="answers">
        <div className="vgn-shell vgn-faq-layout">
          <div><h2>Questions</h2></div>
          <div className="vgn-faq-items">
            <details><summary>Do I need to install anything?<ChevronRight size={19}/></summary><p>VisionGuard runs in a supported browser. A modern Chromium-based browser such as Chrome or Edge is recommended.</p></details>
            <details><summary>Can I use my own footage?<ChevronRight size={19}/></summary><p>Yes. Open a local video, use a supported camera or share an authorized browser tab. Included sample footage is also available.</p></details>
            <details><summary>Does VisionGuard upload my video?<ChevronRight size={19}/></summary><p>Detection happens in your browser. A copy of your video is kept on your device so it survives a refresh, which you can switch off. Cloud backup requires an explicit upload.</p></details>
            <details><summary>Does VisionGuard measure speed?<ChevronRight size={19}/></summary><p>Only on the sample clip, estimated from its lane markings and not verified. Other video shows vehicles as moving or stopped, because a camera alone cannot tell distance. Review flags require human judgment and are not proof of an offence.</p></details>
          </div>
        </div>
      </section>

      <section className="vgn-cta">
        <div className="vgn-shell">
          <div><h2>Try it on your own footage.</h2><p className="vgn-cta-copy">Or start with the included clip. An account takes a minute.</p></div>
          <div className="vgn-cta-actions">
            <a href="/register" className="vgn-button vgn-button-accent">Get started <ArrowUpRight size={17}/></a>
            <a href="/login" className="vgn-text-action">Sign in <ArrowRight size={16}/></a>
          </div>
        </div>
      </section>
    </main>
    <footer className="vgn-footer vgn-shell">
      <Brand/>
      <a href="https://github.com/Syed-Nazeer-07/VisionGuard">Source code on GitHub</a>
    </footer>
  </div>;
}
